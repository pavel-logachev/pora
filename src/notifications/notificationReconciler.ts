import type { MedicationCourse } from '../domain/medicationCourse';
import {
  buildNotificationPlan,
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

export async function reconcileMedicationNotifications(
  adapter: NotificationSchedulerAdapter,
  courses: MedicationCourse[],
  now = new Date(),
  options: NotificationPlanOptions = {},
) {
  const scheduled = await adapter.getScheduled();
  const managed = scheduled.filter(
    (notification) => notification.source === 'pora-medication-reminder',
  );
  const existingById = new Map(managed.map((item) => [item.identifier, item.signature]));

  const plan = buildNotificationPlan(courses, now, options);
  const plannedSignatures = new Map(plan.map((job) => [job.id, notificationJobSignature(job)]));

  // Cancel only notifications that are no longer planned or whose trigger/content changed.
  const toCancel = managed.filter((item) => {
    const wanted = plannedSignatures.get(item.identifier);
    return !wanted || !item.signature || item.signature !== wanted;
  });
  await Promise.all(toCancel.map((notification) => adapter.cancel(notification.identifier)));

  const toSchedule = plan.filter((job) => {
    const existing = existingById.get(job.id);
    return !existing || existing !== plannedSignatures.get(job.id);
  });
  for (const job of toSchedule) await adapter.schedule(job);
  return plan.length;
}
