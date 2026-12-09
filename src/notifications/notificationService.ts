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
import type { MedicationEvent } from '../domain/medicationDay';
import { notificationJobSignature, type MedicationNotificationJob } from './notificationPlan';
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

export interface MedicationNotificationData extends Record<string, unknown> {
  source: 'pora-medication-reminder';
  courseId: string;
  doseId: string;
  scheduledMinutes: number;
  scheduledDayKey?: string;
  /** `stock` reminders have no intake buttons. Missing in reminders scheduled by 1.x. */
  kind?: 'dose' | 'repeat' | 'stock';
  /** Fingerprint of trigger + copy so reconciliation leaves unchanged alarms untouched. */
  planSig?: string;
}

/** Brand accent used for the notification icon tint and LED. */
export const notificationAccent = '#0F6B58';

function permissionState(status: string): NotificationPermissionState {
  if (status === 'granted') return 'granted';
  if (status === 'denied') return 'denied';
  return 'not-determined';
}

function contentData(job: MedicationNotificationJob): MedicationNotificationData {
  return {
    source: 'pora-medication-reminder',
    courseId: job.courseId,
    doseId: job.doseId,
    scheduledMinutes: job.scheduledMinutes,
    ...(job.scheduledDayKey ? { scheduledDayKey: job.scheduledDayKey } : {}),
    kind: job.kind,
    planSig: notificationJobSignature(job),
  };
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
        data: contentData(job),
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

export async function initializeNotificationSystem() {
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

export interface ReconcileOptions {
  events?: MedicationEvent[];
  repeatMinutes?: number | null;
}

let reconcileQueue: Promise<number> = Promise.resolve(0);
let reconcileGeneration = 0;

/**
 * Rebuilds the schedule. Runs one at a time and only the latest request is applied: two
 * overlapping runs would each cancel and re-add jobs, and a run with older events could
 * bring back repeats for a dose that was just snoozed or taken.
 */
export function reconcileNotificationSchedule(
  courses: MedicationCourse[],
  options: ReconcileOptions = {},
  now?: Date,
): Promise<number> {
  if (Platform.OS === 'web') return Promise.resolve(0);
  const generation = ++reconcileGeneration;
  reconcileQueue = reconcileQueue
    .catch(() => 0)
    .then(async () => {
      if (generation !== reconcileGeneration) return 0;
      await initializeNotificationSystem();
      const capability = await getNotificationCapability();
      if (capability.permission !== 'granted') return 0;
      return reconcileMedicationNotifications(
        expoNotificationAdapter,
        courses,
        now ?? new Date(),
        options,
      );
    });
  return reconcileQueue;
}

/** Removes reminders for a dose that is already answered from the notification shade. */
export async function dismissPresentedDoseNotifications(doseId: string, dayKey?: string) {
  if (Platform.OS === 'web') return;
  const presented = await Notifications.getPresentedNotificationsAsync();
  await Promise.all(
    presented
      .filter(({ request }) => {
        const data = request.content.data as Record<string, unknown> | undefined;
        if (data?.source !== 'pora-medication-reminder' || data.doseId !== doseId) return false;
        return !dayKey || !data.scheduledDayKey || data.scheduledDayKey === dayKey;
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
  await (reconcileQueue = reconcileQueue
    .catch(() => 0)
    .then(async () => {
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
      return 1;
    }));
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

export { Notifications };
