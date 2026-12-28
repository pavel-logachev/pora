import {
  notificationActionPostponed,
  notificationActionTaken,
} from './notificationConstants';
import { notificationResponseToAction } from './notificationActions';

const response = {
  actionIdentifier: notificationActionTaken,
  notification: {
    date: new Date(2026, 6, 28, 9, 0, 0).getTime(),
    request: {
      identifier: 'pora:course-1:time-9:daily',
      content: {
        body: 'Телмисартан 40 мг · 1 таблетка',
        data: {
          source: 'pora-medication-reminder',
          courseId: 'course-1',
          doseId: 'time-9',
          scheduledMinutes: 540,
        },
      },
    },
  },
};

describe('notification actions', () => {
  it('creates an idempotent taken event scoped to the delivered local day', () => {
    const first = notificationResponseToAction(
      response,
      new Date(2026, 6, 28, 9, 2, 0),
    );
    const second = notificationResponseToAction(
      response,
      new Date(2026, 6, 28, 9, 3, 0),
    );

    expect(first?.event).toMatchObject({
      id: `notification:time-9:2026-07-28:${response.notification.date}:PORA_TAKEN`,
      type: 'taken',
      doseId: 'time-9',
      dayKey: '2026-07-28',
    });
    expect(first?.notificationIdentifier).toBe('pora:course-1:time-9:daily');
    expect(second?.event.id).toBe(first?.event.id);
  });

  it('creates a ten-minute postpone event and a snooze request', () => {
    const action = notificationResponseToAction(
      { ...response, actionIdentifier: notificationActionPostponed },
      new Date(2026, 6, 28, 23, 55, 0),
    );

    expect(action?.event).toMatchObject({
      type: 'postponed',
      minutes: 10,
    });
    expect(action?.snooze?.date).toEqual(new Date(2026, 6, 29, 0, 5, 0));
    // Shown after midnight, it is still about the morning of the 28th.
    expect(action?.snooze?.data.scheduledDayKey).toBe('2026-07-28');
  });

  it('tells apart presses on reminders that reuse one identifier', () => {
    const again = {
      ...response,
      notification: { ...response.notification, date: response.notification.date + 10 * 60_000 },
    };
    expect(notificationResponseToAction(again)?.event.id).not.toBe(
      notificationResponseToAction(response)?.event.id,
    );
  });

  it('fits the 128 characters the sync server allows for an event id', () => {
    const uuid = '123e4567-e89b-42d3-a456-426614174000';
    const { request } = response.notification;
    const action = notificationResponseToAction({
      actionIdentifier: notificationActionPostponed,
      notification: {
        ...response.notification,
        request: {
          identifier: `pora:${uuid}:${uuid}:2026-07-28:repeat-1`,
          content: {
            ...request.content,
            data: { ...request.content.data, courseId: uuid, doseId: uuid },
          },
        },
      },
    });
    expect(action?.event.id.length).toBeLessThanOrEqual(128);
  });

  it.each([
    ['a late dose delivered after midnight', 23 * 60 + 50, new Date(2026, 6, 29, 0, 5), '2026-07-28'],
    ['a morning dose seen two zones to the west', 540, new Date(2026, 6, 28, 7, 0), '2026-07-28'],
  ])('answers the right day: %s', (_case, scheduledMinutes, deliveredAt, dayKey) => {
    const { request } = response.notification;
    const action = notificationResponseToAction({
      ...response,
      notification: {
        date: deliveredAt.getTime(),
        request: {
          ...request,
          content: { ...request.content, data: { ...request.content.data, scheduledMinutes } },
        },
      },
    });
    expect(action?.event.dayKey).toBe(dayKey);
  });
});
