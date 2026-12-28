import { buildNotificationPlan, currentAnswers } from './notificationPlan';
import type { MedicationCourse } from '../domain/medicationCourse';
import type { MedicationEvent } from '../domain/medicationDay';

function course(
  overrides: Partial<MedicationCourse> = {},
): MedicationCourse {
  return {
    id: 'course-1',
    medicationId: 'med-1',
    medicationName: 'Телмисартан',
    strength: '40 мг',
    dose: '1 таблетка',
    startDay: '2026-07-01',
    endDay: null,
    isPaused: false,
    scheduledTimes: [
      { id: 'time-9', scheduledMinutes: 9 * 60 },
      { id: 'time-21', scheduledMinutes: 21 * 60 },
    ],
    stockQuantity: 28,
    stockUnit: 'таблеток',
    lowStockThreshold: 5,
    createdAt: '2026-07-01T08:00:00.000Z',
    updatedAt: '2026-07-01T08:00:00.000Z',
    ...overrides,
  };
}

describe('notification plan', () => {
  it('uses recurring local-time alarms for an active ongoing course', () => {
    const jobs = buildNotificationPlan(
      [course()],
      new Date(2026, 6, 28, 12, 0, 0),
    );

    expect(jobs.filter((job) => job.kind === 'dose').map((job) => job.trigger)).toEqual([
      { kind: 'daily', hour: 9, minute: 0 },
      { kind: 'daily', hour: 21, minute: 0 },
    ]);
    expect(jobs[0]).toMatchObject({
      id: 'pora:course-1:time-9:daily',
      doseId: 'time-9',
      title: 'Пора: Телмисартан 40 мг',
    });
  });

  it('uses dated alarms for a finite course and does not schedule past doses', () => {
    const jobs = buildNotificationPlan(
      [
        course({
          startDay: '2026-07-28',
          endDay: '2026-07-29',
          scheduledTimes: [{ id: 'time-9', scheduledMinutes: 9 * 60 }],
        }),
      ],
      new Date(2026, 6, 28, 12, 0, 0),
    );

    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.id).toBe('pora:course-1:time-9:2026-07-29');
    expect(jobs[0]?.trigger.kind).toBe('date');
    if (jobs[0]?.trigger.kind === 'date') {
      expect(jobs[0].trigger.date).toEqual(new Date(2026, 6, 29, 9, 0, 0));
    }
  });

  it('omits paused and already completed courses', () => {
    const jobs = buildNotificationPlan(
      [
        course({ id: 'paused', isPaused: true }),
        course({ id: 'ended', endDay: '2026-07-20' }),
      ],
      new Date(2026, 6, 28, 12, 0, 0),
    );

    expect(jobs).toEqual([]);
  });

  it('schedules weekly alarms for chosen weekdays and dated alarms for intervals and cycles', () => {
    const now = new Date(2026, 6, 28, 12, 0, 0); // Tuesday
    const weekly = buildNotificationPlan(
      [course({ schedule: { kind: 'weekdays', weekdays: [1, 4] }, stockQuantity: null })],
      now,
    );
    expect(weekly.map((job) => job.trigger)).toEqual([
      { kind: 'weekly', weekday: 2, hour: 9, minute: 0 },
      { kind: 'weekly', weekday: 2, hour: 21, minute: 0 },
      { kind: 'weekly', weekday: 5, hour: 9, minute: 0 },
      { kind: 'weekly', weekday: 5, hour: 21, minute: 0 },
    ]);

    const everyOtherDay = buildNotificationPlan(
      [
        course({
          startDay: '2026-07-27',
          schedule: { kind: 'interval', everyDays: 2 },
          scheduledTimes: [{ id: 'time-9', scheduledMinutes: 9 * 60 }],
          stockQuantity: null,
        }),
      ],
      now,
      { horizonDays: 6 },
    );
    expect(everyOtherDay.map((job) => job.scheduledDayKey)).toEqual([
      '2026-07-29',
      '2026-07-31',
      '2026-08-02',
    ]);

    const cycle = buildNotificationPlan(
      [
        course({
          startDay: '2026-07-27',
          schedule: { kind: 'cycle', onDays: 2, offDays: 3 },
          scheduledTimes: [{ id: 'time-9', scheduledMinutes: 9 * 60 }],
          stockQuantity: null,
        }),
      ],
      now,
      { horizonDays: 8 },
    );
    expect(cycle.map((job) => job.scheduledDayKey)).toEqual(['2026-08-01', '2026-08-02']);
  });

  it('never schedules «as needed» courses', () => {
    const jobs = buildNotificationPlan(
      [course({ schedule: { kind: 'asNeeded' }, scheduledTimes: [] })],
      new Date(2026, 6, 28, 12, 0, 0),
    );
    expect(jobs).toEqual([]);
  });

  it('repeats an unanswered dose and stops once it is taken', () => {
    const now = new Date(2026, 6, 28, 9, 5, 0);
    const single = course({
      scheduledTimes: [{ id: 'time-9', scheduledMinutes: 9 * 60 }],
      stockQuantity: null,
    });
    const repeats = buildNotificationPlan([single], now, { repeatMinutes: 15 }).filter(
      (job) => job.kind === 'repeat' && job.scheduledDayKey === '2026-07-28',
    );
    expect(repeats.map((job) => job.trigger)).toEqual([
      { kind: 'date', date: new Date(2026, 6, 28, 9, 15, 0) },
      { kind: 'date', date: new Date(2026, 6, 28, 9, 30, 0) },
      { kind: 'date', date: new Date(2026, 6, 28, 9, 45, 0) },
    ]);

    const afterTaken = buildNotificationPlan([single], now, {
      repeatMinutes: 15,
      events: [
        {
          id: 'taken',
          type: 'taken',
          doseId: 'time-9',
          dayKey: '2026-07-28',
          recordedAt: now.toISOString(),
        },
      ],
    }).filter((job) => job.kind === 'repeat' && job.scheduledDayKey === '2026-07-28');
    expect(afterTaken).toEqual([]);
  });

  it('leaves the recurring alarm of a dose marked ahead alone and tells Android to keep it silent', () => {
    const now = new Date(2026, 6, 28, 8, 40, 0);
    const taken: MedicationEvent = {
      id: 'early',
      type: 'taken',
      doseId: 'time-9',
      dayKey: '2026-07-28',
      recordedAt: now.toISOString(),
    };
    const undone: MedicationEvent = {
      id: 'undo',
      type: 'undone',
      targetEventId: 'early',
      dayKey: '2026-07-28',
      recordedAt: now.toISOString(),
    };
    const doses = (overrides: Partial<MedicationCourse>, events: MedicationEvent[]) =>
      buildNotificationPlan([course({ stockQuantity: null, ...overrides })], now, { events })
        .filter((job) => job.kind === 'dose' && job.doseId === 'time-9')
        .map((job) => job.id.replace('pora:course-1:time-9:', ''));

    expect(doses({}, [taken])).toEqual(['daily']);
    expect(doses({ schedule: { kind: 'weekdays', weekdays: [2, 5] } }, [taken])).toEqual([
      'weekly-2',
      'weekly-5',
    ]);
    expect(doses({ endDay: '2026-07-30' }, [taken])).toEqual(['2026-07-29', '2026-07-30']);
    expect(doses({ endDay: '2026-07-30' }, [taken, undone])[0]).toBe('2026-07-28');

    expect(currentAnswers([course()], [taken], now)).toEqual([
      { doseId: 'time-9', dayKey: '2026-07-28', state: 'answered' },
    ]);
    expect(currentAnswers([course()], [taken, undone], now)).toEqual([]);
  });

  it('tells Android when a postponed dose is due, yesterday’s included', () => {
    const postponed: MedicationEvent = {
      id: 'late',
      type: 'postponed',
      doseId: 'time-9',
      dayKey: '2026-07-28',
      recordedAt: new Date(2026, 6, 28, 23, 55).toISOString(),
      minutes: 10,
    };
    const until = new Date(2026, 6, 29, 0, 5).getTime();
    expect(currentAnswers([course()], [postponed], new Date(2026, 6, 29, 0, 1))).toEqual([
      { doseId: 'time-9', dayKey: '2026-07-28', state: 'postponed', until },
    ]);
    // Also once that moment has passed: the reminders are over with it, but the widget goes on showing it.
    expect(currentAnswers([course()], [postponed], new Date(until + 60_000))).toHaveLength(1);
  });

  it('keeps a snoozed dose across reconciles and moves repeats after it', () => {
    const now = new Date(2026, 6, 28, 9, 16, 0);
    const single = course({
      scheduledTimes: [{ id: 'time-9', scheduledMinutes: 9 * 60 }],
      stockQuantity: null,
    });
    const events = [
      {
        id: 'snooze',
        type: 'postponed' as const,
        doseId: 'time-9',
        dayKey: '2026-07-28',
        recordedAt: new Date(2026, 6, 28, 9, 15, 30).toISOString(),
        minutes: 10,
      },
    ];
    const jobs = buildNotificationPlan([single], now, { repeatMinutes: 15, events }).filter(
      (job) => job.kind === 'repeat' && job.scheduledDayKey === '2026-07-28',
    );
    // «+10 мин» pressed at 09:15:30 means 09:25:30, then the remaining repeat at 09:45.
    expect(jobs.map((job) => [job.id.endsWith(':snooze'), job.trigger])).toEqual([
      [true, { kind: 'date', date: new Date(2026, 6, 28, 9, 25, 30) }],
      [false, { kind: 'date', date: new Date(2026, 6, 28, 9, 45, 0) }],
    ]);
    expect(jobs[0].title).toBe('Вы просили напомнить: Телмисартан 40 мг');

    // Even with repeats switched off the snooze itself survives.
    const withoutRepeats = buildNotificationPlan([single], now, { repeatMinutes: null, events });
    expect(withoutRepeats.filter((job) => job.id.endsWith(':snooze'))).toHaveLength(1);
  });

  it('warns about the stock on the day it reaches the threshold', () => {
    const jobs = buildNotificationPlan(
      [course({ stockQuantity: 9, lowStockThreshold: 5 })],
      new Date(2026, 6, 28, 12, 0, 0),
    );
    const stock = jobs.find((job) => job.kind === 'stock');
    // 2 tablets a day: 9 → 5 in two days.
    expect(stock?.scheduledDayKey).toBe('2026-07-30');
    expect(stock?.title).toBe('Заканчивается Телмисартан 40 мг');
  });

  it('accounts for schedule density when scheduling low-stock warnings', () => {
    const weekly = course({
      schedule: { kind: 'weekdays', weekdays: [1, 4] },
      scheduledTimes: [{ id: 'time-9', scheduledMinutes: 540 }],
      stockQuantity: 9,
      lowStockThreshold: 5,
    });
    const jobs = buildNotificationPlan([weekly], new Date(2026, 6, 28, 12, 0, 0));
    const stock = jobs.find((job) => job.kind === 'stock');
    // 2 doses per week (~2/7 per day): 4 tablets above threshold last 14 days (2026-08-11), not 4 days.
    expect(stock?.scheduledDayKey).toBe('2026-08-11');
  });

  it('keeps snooze reminders crossing midnight accurate', () => {
    const lateCourse = course({
      scheduledTimes: [{ id: 'time-late', scheduledMinutes: 23 * 60 + 50 }],
    });
    const now = new Date(2026, 6, 28, 23, 55, 0);
    const events: MedicationEvent[] = [
      {
        id: 'p-midnight',
        type: 'postponed',
        doseId: 'time-late',
        dayKey: '2026-07-28',
        recordedAt: now.toISOString(),
        minutes: 10,
      },
    ];
    const jobs = buildNotificationPlan([lateCourse], now, { repeatMinutes: null, events });
    const snooze = jobs.find((job) => job.id.endsWith(':snooze'));
    expect(snooze?.trigger).toEqual({
      kind: 'date',
      date: new Date(2026, 6, 29, 0, 5, 0),
    });
  });
});
