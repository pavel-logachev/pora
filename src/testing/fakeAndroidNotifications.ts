import type { NotificationResponse } from 'expo-notifications';

import { isScheduledOn } from '../domain/courseSchedule';
import { localTime, shiftDay } from '../domain/localDay';
import {
  notificationData,
  reminderDayKey,
  snoozeNotificationId,
  type MedicationNotificationData,
} from '../notifications/notificationPlan';
import contract from '../../modules/pora-device-settings/contract/doseWidget.json';
import type { WidgetCourse } from '../notifications/widgetSchedule';
import { FakeDoseAnswers } from './fakeDoseAnswers';

type Trigger = {
  type: string;
  date?: Date;
  hour?: number;
  minute?: number;
  weekday?: number;
};
interface Request {
  identifier: string;
  content: { title: string; body: string; data: Record<string, unknown> };
  trigger: Trigger;
}
type Response = NotificationResponse;

function nextFire({ type, date, hour = 0, minute = 0, weekday }: Trigger, after: Date): Date | null {
  if (type === 'date') return date && date > after ? date : null;
  const next = new Date(after);
  next.setHours(hour, minute, 0, 0);
  while (next <= after || (type === 'weekly' && next.getDay() + 1 !== weekday)) {
    next.setDate(next.getDate() + 1);
  }
  return next;
}

/**
 * AlarmManager and the notification shade behind the expo-notifications API. As on a phone, every call is a
 * round trip that takes time, the alarms outlive the app, and nothing reaches them once the process is gone.
 * `native` is the app's own module: its calls are synchronous, and the answers it stores outlive the app too.
 */
export class FakeAndroidNotifications {
  latency = 20;
  /** Extra delay for a named call, to line up a race. */
  slow: Record<string, number> = {};
  /** The next calls with this name that fail. */
  failing: Record<string, number> = {};
  /** Calls still on their way. */
  pending = 0;
  alarms = new Map<string, Request>();
  shade: { date: number; request: Request }[] = [];
  /** What came due but was not shown, because the dose had been answered. */
  silenced: string[] = [];
  answers = new FakeDoseAnswers();
  /** What the home screen widget works from. */
  widgetSchedule: WidgetCourse[] = [];
  alive = true;
  private listeners = new Set<(response: Response) => void>();
  private lastResponse: Response | null = null;

  killApp() {
    this.alive = false;
    this.listeners.clear();
  }

  /** The icon is tapped: a new process, which knows nothing about the last press. */
  restartApp() {
    this.alive = true;
    this.lastResponse = null;
  }

  /** Lets the clock run and returns what popped up, as «09:15 title». */
  advanceTo(until: Date): string[] {
    const shown: string[] = [];
    for (;;) {
      const now = new Date();
      const [next] = [...this.alarms.values()]
        .flatMap((request) => {
          const at = nextFire(request.trigger, now);
          return at && at <= until ? [{ at, request }] : [];
        })
        .sort((left, right) => left.at.getTime() - right.at.getTime());
      if (!next) break;
      jest.setSystemTime(next.at);
      const { identifier, content } = next.request;
      this.goOn(next.request, next.at);
      if (next.request.trigger.type === 'date') this.alarms.delete(identifier);
      const line = `${next.at.toTimeString().slice(0, 5)} ${content.title}`;
      if (this.answers.silences(identifier, content.data, next.at, (id) => this.alarms.has(id))) {
        this.silenced.push(line);
        continue;
      }
      this.shade = this.shade.filter(({ request }) => request.identifier !== identifier);
      this.shade.push({ date: next.at.getTime(), request: next.request });
      shown.push(line);
    }
    jest.setSystemTime(until);
    return shown;
  }

  /** ReminderChain.kt for tests. Both are held to modules/pora-device-settings/contract/reminderChain.json. */
  private goOn({ identifier, content, trigger }: Request, now: Date) {
    const data = content.data as MedicationNotificationData;
    if (data.source !== 'pora-medication-reminder' || data.kind !== 'dose' || identifier.endsWith(':snooze')) {
      return;
    }
    const { courseId, doseId, scheduledMinutes, repeat } = data;
    const add = (
      kind: 'dose' | 'repeat',
      suffix: string,
      scheduledDayKey: string,
      minutes: number,
      { title, body }: { title: string; body: string },
    ) => {
      const id = `pora:${courseId}:${doseId}:${scheduledDayKey}${suffix}`;
      const date = localTime(scheduledDayKey, minutes);
      if (this.alarms.has(id)) return;
      const job = { id, kind, courseId, doseId, scheduledMinutes, scheduledDayKey, title, body };
      this.alarms.set(id, {
        identifier: id,
        content: {
          ...content,
          title,
          body,
          data: notificationData({
            ...job,
            trigger: { kind: 'date', date },
            ...(kind === 'dose' && repeat ? { repeat } : {}),
          }),
        },
        trigger: { ...trigger, type: 'date', date },
      });
    };

    const dayKey = reminderDayKey(data, now);
    const answer = this.answers.latest(doseId, dayKey);
    if (repeat && !(answer?.state === 'answered' && !('id' in answer))) {
      const postponed = answer?.state === 'postponed' ? (answer.until ?? 0) + (repeat.minutes - 1) * 60_000 : 0;
      for (let index = 1; index <= 3; index += 1) {
        const minutes = scheduledMinutes + index * repeat.minutes;
        if (localTime(dayKey, minutes).getTime() <= Math.max(now.getTime(), postponed)) continue;
        add('repeat', `:repeat-${index}`, dayKey, minutes, repeat);
      }
    }
    if (!data.scheduledDayKey) return;
    const course = this.widgetSchedule.find(({ times }) =>
      times.some((time) => time.doseId === doseId && time.minutes === scheduledMinutes),
    );
    if (!course) return;
    for (let offset = 1, found = 0; offset <= 366 && (offset <= 14 || found < 2); offset += 1) {
      const next = shiftDay(dayKey, offset);
      if (course.endDay && next > course.endDay) break;
      if (!isScheduledOn(course.schedule, course.startDay, next)) continue;
      add('dose', '', next, scheduledMinutes, content);
      found += 1;
    }
  }

  /**
   * Presses a button on the newest reminder in the shade. Like PoraNotificationsService.kt, the phone stores
   * the press before the app hears of it, and needs no app for that.
   */
  press(actionIdentifier: string) {
    const notification = this.shade.pop();
    if (!notification) throw new Error('The shade is empty');
    this.rememberPress(actionIdentifier, notification);
    const response = { actionIdentifier, notification } as unknown as Response;
    this.lastResponse = response;
    for (const listener of this.listeners) listener(response);
  }

  /**
   * «Принял» on the home screen widget, or its undo. Like DoseWidget.kt, it only stores the mark and clears the
   * shade; the app does not hear of it. Returns the id of the event. DoseWidgetTest.kt holds the phone to the
   * same templates.
   */
  pressWidget(doseId: string, dayKey: string, undo?: string): string {
    const now = new Date();
    const values: Record<string, string> = {
      doseId,
      dayKey,
      ms: String(now.getTime()),
      iso: now.toISOString(),
      target: undo ?? '',
    };
    const answer = JSON.stringify(undo ? contract.undone : contract.taken).replace(
      /\{(\w+)\}/g,
      (_match, name: string) => values[name],
    );
    this.answers.remember(answer);
    if (!undo) {
      this.shade = this.shade.filter(
        ({ date, request: { content } }) =>
          content.data.doseId !== doseId || reminderDayKey(content.data, new Date(date)) !== dayKey,
      );
    }
    return (JSON.parse(answer) as { id: string }).id;
  }

  private rememberPress(actionIdentifier: string, shown: { date: number; request: Request }) {
    // A copy, as on the phone: the alarm itself keeps the data it was scheduled with.
    const { date, request } = JSON.parse(JSON.stringify(shown)) as typeof shown;
    const { data } = request.content;
    const doseId = String(data.doseId);
    const dayKey = reminderDayKey(data, new Date(date));
    data.scheduledDayKey = dayKey;
    const pressedAt = Date.now();
    const until = pressedAt + 10 * 60_000;
    const postpones = actionIdentifier === 'PORA_POSTPONED_10';
    if (postpones) {
      const identifier = snoozeNotificationId(String(data.courseId), doseId, dayKey);
      const trigger = { type: 'date', date: new Date(until) };
      this.alarms.set(identifier, { ...request, identifier, trigger });
    }
    this.answers.remember(
      JSON.stringify({
        id: `notification:${doseId}:${dayKey}:${date}:${actionIdentifier}`,
        doseId,
        dayKey,
        ...(postpones ? { state: 'postponed', until } : { state: 'answered' }),
        pressedAt,
        response: { actionIdentifier, notification: { date, request } },
      }),
    );
  }

  private async call<T>(name: string, operation: () => T): Promise<T> {
    this.pending += 1;
    await new Promise((resolve) => setTimeout(resolve, this.latency + (this.slow[name] ?? 0)));
    this.pending -= 1;
    if (!this.alive) throw new Error('The process is gone');
    if (this.failing[name]) {
      this.failing[name] -= 1;
      throw new Error(`${name} failed`);
    }
    return operation();
  }

  readonly native = {
    canScheduleExactAlarms: () => true,
    isIgnoringBatteryOptimizations: () => true,
    rememberAnswer: (answer: string) => {
      if (this.alive) this.answers.remember(answer);
    },
    pendingAnswers: () => this.answers.pendingJson(),
    settleAnswers: (ids: string[], known: string | null) => {
      if (this.alive) this.answers.settle(ids, known);
    },
    setWidgetSchedule: (schedule: string) => {
      if (this.alive) this.widgetSchedule = JSON.parse(schedule) as WidgetCourse[];
    },
    canPinWidget: () => true,
    pinWidget: () => undefined,
  };

  readonly api = {
    AndroidImportance: { MAX: 7 },
    AndroidNotificationPriority: { MAX: 'max' },
    AndroidNotificationVisibility: { PUBLIC: 1 },
    SchedulableTriggerInputTypes: { DAILY: 'daily', WEEKLY: 'weekly', DATE: 'date', TIME_INTERVAL: 'timeInterval' },
    setNotificationHandler: () => undefined,
    setNotificationChannelAsync: () => this.call('channel', () => null),
    setNotificationCategoryAsync: () => this.call('category', () => null),
    getPermissionsAsync: () => this.call('permissions', () => ({ status: 'granted' })),
    requestPermissionsAsync: () => this.call('permissions', () => ({ status: 'granted' })),
    getAllScheduledNotificationsAsync: () => this.call('getScheduled', () => [...this.alarms.values()]),
    scheduleNotificationAsync: (request: Request) =>
      this.call('schedule', () => {
        if (nextFire(request.trigger, new Date())) this.alarms.set(request.identifier, request);
        else this.alarms.delete(request.identifier);
        return request.identifier;
      }),
    cancelScheduledNotificationAsync: (identifier: string) =>
      this.call('cancel', () => void this.alarms.delete(identifier)),
    getPresentedNotificationsAsync: () => this.call('getPresented', () => [...this.shade]),
    dismissNotificationAsync: (identifier: string) =>
      this.call('dismiss', () => {
        this.shade = this.shade.filter(({ request }) => request.identifier !== identifier);
      }),
    addNotificationResponseReceivedListener: (listener: (response: Response) => void) => {
      this.listeners.add(listener);
      return { remove: () => this.listeners.delete(listener) };
    },
    getLastNotificationResponse: () => this.lastResponse,
    clearLastNotificationResponse: () => {
      this.lastResponse = null;
    },
  };
}
