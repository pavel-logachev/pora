import type { MedicationCourse } from '../domain/medicationCourse';
import { buildNotificationPlan, notificationJobSignature } from './notificationPlan';
import {
  reconcileMedicationNotifications,
  type NotificationSchedulerAdapter,
} from './notificationReconciler';

const activeCourse: MedicationCourse = {
  id: 'course-1',
  medicationId: 'med-1',
  medicationName: 'Телмисартан',
  strength: '40 мг',
  dose: '1 таблетка',
  startDay: '2026-07-01',
  endDay: null,
  isPaused: false,
  scheduledTimes: [{ id: 'time-9', scheduledMinutes: 540 }],
  stockQuantity: null,
  stockUnit: null,
  lowStockThreshold: null,
  createdAt: '2026-07-01T00:00:00.000Z',
  updatedAt: '2026-07-01T00:00:00.000Z',
};

describe('notification reconciliation', () => {
  it('replaces only Pora jobs and preserves other app notifications', async () => {
    const cancelled: string[] = [];
    const scheduled: string[] = [];
    const adapter: NotificationSchedulerAdapter = {
      getScheduled: async () => [
        { identifier: 'old-pora', source: 'pora-medication-reminder' },
        { identifier: 'foreign', source: 'another-feature' },
      ],
      cancel: async (identifier) => {
        cancelled.push(identifier);
      },
      schedule: async (job) => {
        scheduled.push(job.id);
      },
    };

    const count = await reconcileMedicationNotifications(
      adapter,
      [activeCourse],
      new Date(2026, 6, 28, 12, 0, 0),
    );

    expect(cancelled).toEqual(['old-pora']);
    expect(scheduled).toEqual(['pora:course-1:time-9:daily']);
    expect(count).toBe(1);
  });

  it('skips cancelling and rescheduling unchanged notifications', async () => {
    const now = new Date(2026, 6, 28, 12, 0, 0);
    const [existingJob] = buildNotificationPlan([activeCourse], now);
    const cancelled: string[] = [];
    const scheduled: string[] = [];
    const adapter: NotificationSchedulerAdapter = {
      getScheduled: async () => [
        {
          identifier: existingJob.id,
          source: 'pora-medication-reminder',
          signature: notificationJobSignature(existingJob),
        },
        { identifier: 'stale-repeat', source: 'pora-medication-reminder', signature: 'old' },
      ],
      cancel: async (identifier) => {
        cancelled.push(identifier);
      },
      schedule: async (job) => {
        scheduled.push(job.id);
      },
    };

    const count = await reconcileMedicationNotifications(adapter, [activeCourse], now);

    expect(cancelled).toEqual(['stale-repeat']);
    expect(scheduled).toEqual([]);
    expect(count).toBe(1);
  });

  it('drops outdated repeats first and a replaced reminder last, and stops when it is outdated', async () => {
    const source = 'pora-medication-reminder';
    const run = async (isCurrent?: () => boolean) => {
      const log: string[] = [];
      await reconcileMedicationNotifications(
        {
          getScheduled: async () => [
            { identifier: 'pora:course-1:time-9:weekly-1', source, signature: 'old' },
            { identifier: 'pora:course-1:time-9:2026-07-28:repeat-2', source, signature: 'old' },
            { identifier: 'pora:course-1:time-9:2026-07-28:snooze', source, signature: 'old' },
          ],
          cancel: async (identifier) => void log.push(`cancel ${identifier.split(':').at(-1)}`),
          schedule: async (job) => void log.push(`schedule ${job.id.split(':').at(-1)}`),
        },
        [activeCourse],
        new Date(2026, 6, 28, 12, 0, 0),
        { isCurrent },
      );
      return log;
    };

    expect(await run()).toEqual([
      'cancel repeat-2',
      'cancel snooze',
      'schedule daily',
      'cancel weekly-1',
    ]);
    expect(await run(() => false)).toEqual([]);
  });

  it('waits for the calls still on their way when one of them fails, then reports the failure', async () => {
    const twoTimes = {
      ...activeCourse,
      scheduledTimes: [
        { id: 'time-9', scheduledMinutes: 540 },
        { id: 'time-21', scheduledMinutes: 1260 },
      ],
    };
    const log: string[] = [];
    const run = reconcileMedicationNotifications(
      {
        getScheduled: async () => [
          { identifier: 'pora:course-1:time-9:weekly-1', source: 'pora-medication-reminder' },
        ],
        cancel: async (identifier) => void log.push(`cancel ${identifier}`),
        schedule: async (job) => {
          if (job.doseId === 'time-9') throw new Error('refused');
          await new Promise((resolve) => setTimeout(resolve, 20));
          log.push(job.id);
        },
      },
      [twoTimes],
      new Date(2026, 6, 28, 12, 0, 0),
    ).finally(() => log.push('finished'));
    await expect(run).rejects.toThrow('refused');
    // The old alarm stays: its replacement was not scheduled.
    expect(log).toEqual(['pora:course-1:time-21:daily', 'finished']);
  });
});
