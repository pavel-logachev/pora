import type { MedicationEvent } from '../domain/medicationDay';
import { toLocalDayKey } from '../domain/localDay';
import {
  notificationActionPostponed,
  notificationActionSkipped,
  notificationActionTaken,
} from './notificationConstants';
import type { MedicationNotificationData } from './notificationService';
import { snoozeNotificationId } from './notificationPlan';

interface NotificationResponseLike {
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
  event: MedicationEvent;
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
  const dayKey =
    data.scheduledDayKey ??
    (Number.isNaN(deliveredAt.getTime())
      ? toLocalDayKey(now)
      : toLocalDayKey(deliveredAt));
  const base = {
    // Daily reminders reuse one identifier every day, so the day is part of the event id: otherwise
    // tomorrow's «Принял» would collide with today's record and be dropped.
    id: `notification:${request.identifier}:${dayKey}:${actionIdentifier}`,
    doseId: data.doseId,
    dayKey,
    recordedAt: now.toISOString(),
  };

  if (actionIdentifier === notificationActionTaken) {
    return {
      notificationIdentifier: request.identifier,
      event: { ...base, type: 'taken' },
    };
  }
  if (actionIdentifier === notificationActionSkipped) {
    return {
      notificationIdentifier: request.identifier,
      event: { ...base, type: 'skipped' },
    };
  }

  const date = new Date(now.getTime() + 10 * 60 * 1000);
  return {
    notificationIdentifier: request.identifier,
    event: {
      ...base,
      type: 'postponed',
      minutes: 10,
    },
    snooze: {
      identifier: snoozeNotificationId(data.courseId, data.doseId, dayKey),
      data,
      title: `Вы просили напомнить: ${(request.content.title ?? '').replace(/^(Пора|Не забудьте|Отложенный прием|Вы просили напомнить): /, '') || 'лекарство'}`,
      body: (request.content.body ?? 'Лекарство из вашего расписания').replace(/\. Еще не отмечено$/, '')
        .replace(/^Прием в (\d{2}:\d{2})/, 'План: $1'),
      date,
    },
  };
}
