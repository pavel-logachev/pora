import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

import PoraDeviceSettings from '../../modules/pora-device-settings/src/PoraDeviceSettingsModule';
import type { MedicationCourse } from '../domain/medicationCourse';
import {
  medicationNotificationCategory,
  medicationNotificationChannel,
  notificationActionPostponed,
  notificationActionSkipped,
  notificationActionTaken,
} from './notificationConstants';
import { answeredDoseIds, type MedicationEvent } from '../domain/medicationDay';
import { notificationResponseToAction, type NotificationResponseLike } from './notificationActions';
import {
  currentAnswers,
  doseDayNotificationIds,
  notificationData,
  notificationJobSignature,
  reminderDayKey,
  type DoseAnswer,
  type MedicationNotificationData,
  type MedicationNotificationJob,
} from './notificationPlan';
import { widgetSchedule } from './widgetSchedule';
import {
  reconcileMedicationNotifications,
  type NotificationSchedulerAdapter,
} from './notificationReconciler';

export type NotificationPermissionState =
  | 'granted'
  | 'denied'
  | 'not-determined';

export interface NotificationCapability {
  permission: NotificationPermissionState;
  exactAlarmsAllowed: boolean;
  ignoringBatteryOptimizations: boolean;
}

/** Brand accent used for the notification icon tint and LED. */
export const notificationAccent = '#0F6B58';

function permissionState(status: string): NotificationPermissionState {
  if (status === 'granted') return 'granted';
  if (status === 'denied') return 'denied';
  return 'not-determined';
}

const expoNotificationAdapter: NotificationSchedulerAdapter = {
  async getScheduled() {
    const notifications = await Notifications.getAllScheduledNotificationsAsync();
    return notifications.map((request) => ({
      identifier: request.identifier,
      source:
        typeof request.content.data?.source === 'string'
          ? request.content.data.source
          : undefined,
      signature:
        typeof request.content.data?.planSig === 'string'
          ? request.content.data.planSig
          : undefined,
    }));
  },
  async cancel(identifier) {
    await Notifications.cancelScheduledNotificationAsync(identifier);
  },
  async schedule(job) {
    let trigger: Notifications.NotificationTriggerInput;
    if (job.trigger.kind === 'daily') {
      trigger = {
        type: Notifications.SchedulableTriggerInputTypes.DAILY,
        hour: job.trigger.hour,
        minute: job.trigger.minute,
        channelId: medicationNotificationChannel,
      };
    } else if (job.trigger.kind === 'weekly') {
      trigger = {
        type: Notifications.SchedulableTriggerInputTypes.WEEKLY,
        weekday: job.trigger.weekday,
        hour: job.trigger.hour,
        minute: job.trigger.minute,
        channelId: medicationNotificationChannel,
      };
    } else {
      trigger = {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: job.trigger.date,
        channelId: medicationNotificationChannel,
      };
    }
    await Notifications.scheduleNotificationAsync({
      identifier: job.id,
      content: {
        title: job.title,
        body: job.body,
        data: notificationData(job),
        sound: 'default',
        color: notificationAccent,
        priority: Notifications.AndroidNotificationPriority.MAX,
        ...(job.kind === 'stock'
          ? {}
          : { categoryIdentifier: medicationNotificationCategory }),
      },
      trigger,
    });
  },
};

let initialization: Promise<void> | undefined;

/** Sets up the handler, the channel and the buttons once per process: every later call is free. */
export function initializeNotificationSystem(): Promise<void> {
  initialization ??= setUpNotificationSystem().catch((error: unknown) => {
    initialization = undefined;
    throw error;
  });
  return initialization;
}

async function setUpNotificationSystem() {
  if (Platform.OS === 'web') return;

  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
      priority: Notifications.AndroidNotificationPriority.MAX,
    }),
  });

  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync(
      medicationNotificationChannel,
      {
        name: 'Прием лекарств',
        description: 'Напоминания по вашему локальному расписанию',
        importance: Notifications.AndroidImportance.MAX,
        enableVibrate: true,
        vibrationPattern: [0, 250, 180, 250],
        lightColor: notificationAccent,
        lockscreenVisibility:
          Notifications.AndroidNotificationVisibility.PUBLIC,
        bypassDnd: false,
        // No `sound` key: the channel keeps the system notification sound. 'default' is looked up
        // as a bundled file and logs an error on every start.
      },
    );
  }

  await Notifications.setNotificationCategoryAsync(
    medicationNotificationCategory,
    [
      {
        identifier: notificationActionTaken,
        buttonTitle: 'Принял',
        options: { opensAppToForeground: true },
      },
      {
        identifier: notificationActionPostponed,
        buttonTitle: 'Отложить 10 мин',
        options: { opensAppToForeground: true },
      },
      {
        identifier: notificationActionSkipped,
        buttonTitle: 'Пропустил',
        options: { opensAppToForeground: true },
      },
    ],
    { previewPlaceholder: 'Напоминание «Пора»' },
  );
}

export async function getNotificationCapability(): Promise<NotificationCapability> {
  if (Platform.OS === 'web') {
    return {
      permission: 'granted',
      exactAlarmsAllowed: true,
      ignoringBatteryOptimizations: true,
    };
  }
  const permission = await Notifications.getPermissionsAsync();
  return {
    permission: permissionState(permission.status),
    exactAlarmsAllowed:
      Platform.OS !== 'android' || PoraDeviceSettings.canScheduleExactAlarms(),
    ignoringBatteryOptimizations:
      Platform.OS !== 'android' ||
      PoraDeviceSettings.isIgnoringBatteryOptimizations(),
  };
}

export async function requestNotificationPermission() {
  if (Platform.OS === 'web') return getNotificationCapability();
  await initializeNotificationSystem();
  const current = await Notifications.getPermissionsAsync();
  if (current.status !== 'granted') {
    await Notifications.requestPermissionsAsync({
      ios: {
        allowAlert: true,
        allowBadge: false,
        allowSound: true,
      },
    });
  }
  return getNotificationCapability();
}

/** What the schedule is built from, as stored on the phone. */
export interface ReminderState {
  courses: MedicationCourse[];
  events: MedicationEvent[];
  repeatMinutes: number | null;
}

/**
 * An answer on its way to the database. Android stores it before the press is even shown as done: from the
 * app and from the widget it carries the event itself, from a reminder button the raw press.
 */
interface PendingAnswer extends DoseAnswer {
  id: string;
  event?: MedicationEvent;
  response?: NotificationResponseLike;
  pressedAt?: number;
}

function pendingAnswers(): PendingAnswer[] {
  return JSON.parse(PoraDeviceSettings.pendingAnswers()) as PendingAnswer[];
}

let reconcileQueue: Promise<unknown> = Promise.resolve();
let latestRequest = 0;
let latestAction = 0;
/** Pending answers that have reached the database: the next rebuild replaces them with what it reads there. */
const recordedAnswers = new Set<string>();

/**
 * Rebuilds the schedule from storage. Runs one at a time, and requests that pile up collapse into the last
 * one. The state is read when the run starts, not when it is requested: a run that carried an older
 * snapshot could bring back repeats for a dose that has been taken since.
 */
export function reconcileNotificationSchedule(
  loadState: () => Promise<ReminderState>,
): Promise<number> {
  if (Platform.OS === 'web') return Promise.resolve(0);
  const request = ++latestRequest;
  const run = reconcileQueue
    .catch(() => undefined)
    .then(async () => {
      if (request !== latestRequest) return 0;
      const action = latestAction;
      const isCurrent = () => action === latestAction;
      const recorded = [...recordedAnswers];
      const { courses, ...options } = await loadState();
      if (isCurrent()) settleAnswers(recorded, courses, options.events);
      await initializeNotificationSystem();
      const { status } = await Notifications.getPermissionsAsync();
      if (status !== 'granted') return 0;
      const shadeCleared = dismissAnsweredNotifications(options.events).catch(() => undefined);
      try {
        return await reconcileMedicationNotifications(expoNotificationAdapter, courses, new Date(), {
          ...options,
          isCurrent,
        });
      } finally {
        await shadeCleared;
      }
    });
  reconcileQueue = run;
  return run;
}

/** Hands Android the schedule and the answers from the database, drops the pending ones they already include. */
function settleAnswers(recorded: string[], courses: MedicationCourse[], events: MedicationEvent[]) {
  const stored = new Set([...recorded, ...events.map(({ id }) => id)]);
  const settled = pendingAnswers().flatMap(({ id }) => (stored.has(id) ? [id] : []));
  PoraDeviceSettings.setWidgetSchedule(JSON.stringify(widgetSchedule(courses)));
  PoraDeviceSettings.settleAnswers(settled, JSON.stringify(currentAnswers(courses, events)));
  for (const id of recorded) recordedAnswers.delete(id);
}

/**
 * Records an intake action together with what it means for the reminders. The answer is on disk before this
 * function first yields, so before the screen shows it. Whatever happens to the app next, Android does not
 * remind about an answered dose, and the event itself is picked up by `recoverPendingAnswers`.
 *
 * `applyNow` changes the alarms next to the database write, the full reconcile follows both.
 */
export async function recordWithReminders({
  event,
  answer,
  applyNow,
  record,
  loadState,
}: {
  event: MedicationEvent;
  answer: DoseAnswer;
  applyNow?: () => Promise<unknown>;
  record: () => Promise<void>;
  loadState: () => Promise<ReminderState>;
}): Promise<void> {
  if (Platform.OS === 'web') return record();
  latestAction += 1;
  PoraDeviceSettings.rememberAnswer(
    JSON.stringify({ ...answer, id: event.id, event } satisfies PendingAnswer),
  );
  const applied = applyNow?.();
  const recorded = settleWhenRecorded(event.id, record);
  reconcileQueue = Promise.allSettled([reconcileQueue, applied, recorded]);
  // Also after a failed write: the alarms then go back to what is actually stored.
  void reconcileNotificationSchedule(loadState).catch(() => undefined);
  await recorded;
}

/** A failed write takes the answer back at once: the dose is not marked, so it has to remind. */
async function settleWhenRecorded(id: string, record: () => Promise<void>) {
  try {
    await record();
    recordedAnswers.add(id);
  } catch (error) {
    PoraDeviceSettings.settleAnswers([id], null);
    throw error;
  }
}

/**
 * Records the answers given outside the app, on the widget or on a reminder, and the ones a closed app has left
 * between the press and the database. Returns how many there were.
 */
export async function recoverPendingAnswers(
  record: (event: MedicationEvent) => Promise<void>,
): Promise<number> {
  if (Platform.OS === 'web') return 0;
  // One that is recorded already only waits for the next rebuild. Recorded again after an undo it would come back.
  const waiting = pendingAnswers().filter(({ id }) => !recordedAnswers.has(id));
  const results = await Promise.allSettled(
    waiting.map(({ id, event, response, pressedAt }) => {
      const answered =
        event ??
        (response && notificationResponseToAction(response, new Date(pressedAt ?? Date.now()))?.event);
      return settleWhenRecorded(id, async () => {
        if (answered) await record(answered);
      });
    }),
  );
  const failed = results.find(({ status }) => status === 'rejected');
  if (failed?.status === 'rejected') throw failed.reason;
  return waiting.length;
}

/** Cancels everything still planned for one dose of one day. */
export async function cancelDoseReminders(courseId: string, doseId: string, dayKey: string) {
  if (Platform.OS === 'web') return;
  // Every call is waited for: a late cancel would take away a repeat that an undo has just brought back.
  await Promise.allSettled(
    doseDayNotificationIds(courseId, doseId, dayKey).map((identifier) =>
      Notifications.cancelScheduledNotificationAsync(identifier),
    ),
  );
}

/** Clears reminders of doses that are already answered from the notification shade. */
async function dismissAnsweredNotifications(events: MedicationEvent[]) {
  const presented = await Notifications.getPresentedNotificationsAsync();
  await Promise.all(
    presented
      .filter(({ date, request }) => {
        const data = request.content.data as Record<string, unknown> | undefined;
        return (
          data?.source === 'pora-medication-reminder' &&
          typeof data.doseId === 'string' &&
          answeredDoseIds(events, reminderDayKey(data, new Date(date))).has(data.doseId)
        );
      })
      .map(({ request }) => Notifications.dismissNotificationAsync(request.identifier)),
  );
}

export async function scheduleSnoozeNotification(
  identifier: string,
  data: MedicationNotificationData,
  title: string,
  body: string,
  date = new Date(Date.now() + 10 * 60 * 1000),
) {
  if (Platform.OS === 'web') return;
  const enriched: MedicationNotificationData = {
    ...data,
    kind: 'repeat',
    planSig: notificationJobSignature({
      id: identifier,
      kind: 'repeat',
      courseId: data.courseId,
      doseId: data.doseId,
      scheduledMinutes: data.scheduledMinutes,
      ...(data.scheduledDayKey ? { scheduledDayKey: data.scheduledDayKey } : {}),
      title,
      body,
      trigger: { kind: 'date', date },
    }),
  };
  await Notifications.scheduleNotificationAsync({
    identifier,
    content: {
      title,
      body,
      data: enriched,
      sound: 'default',
      color: notificationAccent,
      priority: Notifications.AndroidNotificationPriority.MAX,
      categoryIdentifier: medicationNotificationCategory,
    },
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.DATE,
      date,
      channelId: medicationNotificationChannel,
    },
  });
}

/** Sends a harmless reminder in a few seconds so the person can hear and see what a real one looks like. */
export async function sendTestNotification(seconds = 5) {
  if (Platform.OS === 'web') return;
  await initializeNotificationSystem();
  await Notifications.scheduleNotificationAsync({
    identifier: `pora:test:${Date.now()}`,
    content: {
      title: 'Пора: проверка напоминания',
      body: 'Так будут выглядеть напоминания о приеме. Если вы это видите и слышите, все работает.',
      data: { source: 'pora-test' },
      color: notificationAccent,
      priority: Notifications.AndroidNotificationPriority.MAX,
    },
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
      seconds,
      channelId: medicationNotificationChannel,
    },
  });
}

export function openExactAlarmSettings() {
  if (Platform.OS === 'android') PoraDeviceSettings.openExactAlarmSettings();
}

export function openBatteryOptimizationSettings() {
  if (Platform.OS === 'android') {
    PoraDeviceSettings.openBatteryOptimizationSettings();
  }
}

/** Whether the phone can put the widget on the home screen from here. */
export function canAddWidget() {
  return Platform.OS === 'android' && PoraDeviceSettings.canPinWidget();
}

export function addWidget() {
  if (Platform.OS === 'android') PoraDeviceSettings.pinWidget();
}

export { Notifications };
