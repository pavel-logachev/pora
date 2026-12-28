import type { MedicationCourse } from '../domain/medicationCourse';
import {
  buildNotificationPlan,
  isFollowUpNotificationId,
  notificationJobSignature,
  type MedicationNotificationJob,
  type NotificationPlanOptions,
} from './notificationPlan';

export interface ScheduledNotificationSummary {
  identifier: string;
  source?: string;
  signature?: string;
}

export interface NotificationSchedulerAdapter {
  getScheduled(): Promise<ScheduledNotificationSummary[]>;
  cancel(identifier: string): Promise<void>;
  schedule(job: MedicationNotificationJob): Promise<void>;
}

export interface ReconcileOptions extends NotificationPlanOptions {
  /** Turns false once a newer action made this plan outdated: the rest of it must not be applied. */
  isCurrent?: () => boolean;
}

/** Alarms handed to the system at a time: one by one the app may be gone before the last of them. */
const scheduleBatch = 16;

export async function reconcileMedicationNotifications(
  adapter: NotificationSchedulerAdapter,
  courses: MedicationCourse[],
  now = new Date(),
  { isCurrent = () => true, ...options }: ReconcileOptions = {},
) {
  const scheduled = await adapter.getScheduled();
  const managed = scheduled.filter(
    (notification) => notification.source === 'pora-medication-reminder',
  );
  const existingById = new Map(managed.map((item) => [item.identifier, item.signature]));

  const plan = buildNotificationPlan(courses, now, options);
  const plannedSignatures = new Map(plan.map((job) => [job.id, notificationJobSignature(job)]));

  const obsolete = managed
    .map(({ identifier }) => identifier)
    .filter((identifier) => !plannedSignatures.has(identifier));
  const errors: unknown[] = [];
  // Waits for every call, the failed ones too: one still on its way would land after the next rebuild and
  // bring back what that one had cancelled.
  const finish = async (calls: Promise<unknown>[]) => {
    for (const result of await Promise.allSettled(calls)) {
      if (result.status === 'rejected') errors.push(result.reason);
    }
  };
  const cancelAll = (identifiers: string[]) =>
    finish(identifiers.map((identifier) => adapter.cancel(identifier)));

  // The process can die between any two steps, so the order decides what is left behind. Repeats of an
  // answered dose go first. A regular reminder goes last, when its replacement is already scheduled: a
  // duplicate is better than a missed dose.
  if (!isCurrent()) return plan.length;
  await cancelAll(obsolete.filter(isFollowUpNotificationId));

  // Scheduling with an identifier that is already in use replaces the old alarm, no cancel is needed.
  const toSchedule = plan.filter((job) => {
    const existing = existingById.get(job.id);
    return !existing || existing !== plannedSignatures.get(job.id);
  });
  for (let start = 0; start < toSchedule.length; start += scheduleBatch) {
    if (!isCurrent()) return plan.length;
    await finish(
      toSchedule.slice(start, start + scheduleBatch).map((job) => adapter.schedule(job)),
    );
  }
  if (errors.length > 0) throw errors[0];

  if (!isCurrent()) return plan.length;
  await cancelAll(obsolete.filter((identifier) => !isFollowUpNotificationId(identifier)));
  if (errors.length > 0) throw errors[0];
  return plan.length;
}
