import type { MedicationEvent, UndoneMedicationEvent } from '../domain/medicationDay';
import {
  notificationActionPostponed,
  notificationActionSkipped,
  notificationActionTaken,
} from './notificationConstants';
import {
  reminderDayKey,
  snoozeNotificationId,
  type MedicationNotificationData,
} from './notificationPlan';

export interface NotificationResponseLike {
  actionIdentifier: string;
  notification: {
    date: number;
    request: {
      identifier: string;
      content: {
        title?: string | null;
        body?: string | null;
        data?: Record<string, unknown>;
      };
    };
  };
}

export interface MedicationNotificationAction {
  notificationIdentifier: string;
  courseId: string;
  event: Exclude<MedicationEvent, UndoneMedicationEvent> & { dayKey: string };
  snooze?: {
    identifier: string;
    data: MedicationNotificationData;
    title: string;
    body: string;
    date: Date;
  };
}

function readMedicationData(
  value: Record<string, unknown> | undefined,
): MedicationNotificationData | null {
  if (
    value?.source !== 'pora-medication-reminder' ||
    value.kind === 'stock' ||
    typeof value.courseId !== 'string' ||
    typeof value.doseId !== 'string' ||
    value.doseId === '' ||
    typeof value.scheduledMinutes !== 'number'
  ) {
    return null;
  }
  return {
    source: 'pora-medication-reminder',
    courseId: value.courseId,
    doseId: value.doseId,
    scheduledMinutes: value.scheduledMinutes,
    ...(typeof value.scheduledDayKey === 'string'
      ? { scheduledDayKey: value.scheduledDayKey }
      : {}),
  };
}

export function notificationResponseToAction(
  response: NotificationResponseLike,
  now = new Date(),
): MedicationNotificationAction | null {
  const { actionIdentifier } = response;
  if (
    actionIdentifier !== notificationActionTaken &&
    actionIdentifier !== notificationActionPostponed &&
    actionIdentifier !== notificationActionSkipped
  ) {
    return null;
  }

  const { request } = response.notification;
  const data = readMedicationData(request.content.data);
  if (!data) return null;

  const deliveredAt = new Date(response.notification.date);
  const delivered = !Number.isNaN(deliveredAt.getTime());
  const dayKey = reminderDayKey(data, delivered ? deliveredAt : now);
  const base = {
    // Reminders reuse identifiers: a daily one every day, a snooze every time it is postponed again. The
    // delivery time tells them apart, otherwise the second «Отложить» or a «Принял» after an undo would
    // collide with the earlier record and be dropped. The same press delivered twice keeps the same id.
    // The sync server takes ids up to 128 characters, so the long request identifier stays out of it.
    id: `notification:${data.doseId}:${dayKey}:${
      delivered ? deliveredAt.getTime() : request.identifier
    }:${actionIdentifier}`,
    doseId: data.doseId,
    dayKey,
    recordedAt: now.toISOString(),
  };

  if (actionIdentifier === notificationActionTaken) {
    return {
      notificationIdentifier: request.identifier,
      courseId: data.courseId,
      event: { ...base, type: 'taken' },
    };
  }
  if (actionIdentifier === notificationActionSkipped) {
    return {
      notificationIdentifier: request.identifier,
      courseId: data.courseId,
      event: { ...base, type: 'skipped' },
    };
  }

  const date = new Date(now.getTime() + 10 * 60 * 1000);
  return {
    notificationIdentifier: request.identifier,
    courseId: data.courseId,
    event: {
      ...base,
      type: 'postponed',
      minutes: 10,
    },
    snooze: {
      identifier: snoozeNotificationId(data.courseId, data.doseId, dayKey),
      // A daily reminder names no day, and the snooze may be shown after midnight.
      data: { ...data, scheduledDayKey: dayKey },
      title: `Вы просили напомнить: ${(request.content.title ?? '').replace(/^(Пора|Не забудьте|Отложенный прием|Вы просили напомнить): /, '') || 'лекарство'}`,
      body: (request.content.body ?? 'Лекарство из вашего расписания').replace(/\. Еще не отмечено$/, '')
        .replace(/^Прием в (\d{2}:\d{2})/, 'План: $1'),
      date,
    },
  };
}
