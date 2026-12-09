import { isScheduledOn, scheduleDensity } from '../domain/courseSchedule';
import {
  courseSchedule,
  isCourseActiveOn,
  type MedicationCourse,
} from '../domain/medicationCourse';
import { toLocalDayKey } from '../domain/localDay';
import { projectMedicationDay, type MedicationEvent } from '../domain/medicationDay';
import { formatStock, parseDoseAmount, stockDaysLeft } from '../domain/stock';

export type NotificationTriggerPlan =
  | { kind: 'daily'; hour: number; minute: number }
  /** `weekday` follows Expo: 1 = Sunday … 7 = Saturday. */
  | { kind: 'weekly'; weekday: number; hour: number; minute: number }
  | { kind: 'date'; date: Date };

export type MedicationNotificationKind = 'dose' | 'repeat' | 'stock';

export interface MedicationNotificationJob {
  id: string;
  kind: MedicationNotificationKind;
  courseId: string;
  doseId: string;
  scheduledMinutes: number;
  scheduledDayKey?: string;
  title: string;
  body: string;
  trigger: NotificationTriggerPlan;
}

export interface NotificationPlanOptions {
  /** Repeat an unanswered reminder every N minutes (up to three times). Null turns repeats off. */
  repeatMinutes?: number | null;
  /** Recorded intakes: a dose that is already taken or skipped gets no repeats. */
  events?: MedicationEvent[];
  horizonDays?: number;
}

const defaultHorizonDays = 60;
/** Android keeps at most 500 alarms per app; dated reminders stay well below that. */
const maxDatedJobs = 320;
const repeatCount = 3;
const repeatWindowHours = 36;
const stockReminderMinutes = 10 * 60;

function localDate(dayKey: string, scheduledMinutes = 0) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKey);
  if (!match) throw new Error(`Некорректная дата курса: ${dayKey}`);
  return new Date(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    Math.floor(scheduledMinutes / 60),
    scheduledMinutes % 60,
    0,
    0,
  );
}

function earlierDay(left: string, right: string) {
  return left < right ? left : right;
}

function laterDay(left: string, right: string) {
  return left > right ? left : right;
}

export function addDays(dayKey: string, days: number) {
  const date = localDate(dayKey);
  date.setDate(date.getDate() + days);
  return toLocalDayKey(date);
}

/** One id per snoozed dose and day: scheduling it again replaces the earlier snooze. */
export function snoozeNotificationId(courseId: string, doseId: string, dayKey: string) {
  return `pora:${courseId}:${doseId}:${dayKey}:snooze`;
}

export function medicationTitle(course: Pick<MedicationCourse, 'medicationName' | 'strength'>) {
  return `${course.medicationName}${course.strength ? ` ${course.strength}` : ''}`;
}

function doseTitle(course: MedicationCourse) {
  return `Пора: ${medicationTitle(course)}`;
}

export function doseBody(
  course: Pick<MedicationCourse, 'dose' | 'foodRelation'>,
  scheduledMinutes?: number,
  repeat = false,
) {
  const what = [course.dose, course.foodRelation?.replace(/ /g, '\u00a0')]
    .filter(Boolean)
    .join(', ');
  if (scheduledMinutes === undefined) return what;
  const hh = String(Math.floor(scheduledMinutes / 60)).padStart(2, '0');
  const mm = String(scheduledMinutes % 60).padStart(2, '0');
  return `${repeat ? 'План:' : 'Прием в'} ${hh}:${mm}${what ? ` · ${what}` : ''}`;
}

function isoToExpoWeekday(isoWeekday: number) {
  return (isoWeekday % 7) + 1;
}

function doseJob(
  course: MedicationCourse,
  time: MedicationCourse['scheduledTimes'][number],
  idSuffix: string,
  trigger: NotificationTriggerPlan,
  scheduledDayKey?: string,
): MedicationNotificationJob {
  return {
    id: `pora:${course.id}:${time.id}:${idSuffix}`,
    kind: 'dose',
    courseId: course.id,
    doseId: time.id,
    scheduledMinutes: time.scheduledMinutes,
    ...(scheduledDayKey ? { scheduledDayKey } : {}),
    title: doseTitle(course),
    body: doseBody(course, time.scheduledMinutes),
    trigger,
  };
}

function stockJob(course: MedicationCourse, now: Date): MedicationNotificationJob | null {
  if (course.stockQuantity === null || course.isPaused) return null;
  const schedule = courseSchedule(course);
  if (schedule.kind === 'asNeeded') return null;
  const amount = parseDoseAmount(course.dose);
  if (!amount) return null;
  const threshold = course.lowStockThreshold ?? 0;
  const perDay = amount * course.scheduledTimes.length * scheduleDensity(schedule);
  if (perDay <= 0) return null;

  const today = toLocalDayKey(now);
  // Days until the stock reaches the threshold, assuming doses are taken as planned.
  const daysUntilLow =
    course.stockQuantity <= threshold
      ? 0
      : Math.max(0, Math.floor((course.stockQuantity - threshold) / perDay));
  let dayKey = addDays(today, daysUntilLow);
  if (course.endDay && dayKey > course.endDay) return null;
  let date = localDate(dayKey, stockReminderMinutes);
  if (date.getTime() <= now.getTime()) {
    dayKey = addDays(dayKey, 1);
    date = localDate(dayKey, stockReminderMinutes);
  }
  const daysLeft = stockDaysLeft({
    dose: course.dose,
    schedule,
    timesPerDay: course.scheduledTimes.length,
    stockQuantity: Math.min(course.stockQuantity, threshold),
  });
  const unit = course.stockUnit ? ` ${course.stockUnit}` : '';
  return {
    id: `pora:stock:${course.id}`,
    kind: 'stock',
    courseId: course.id,
    doseId: '',
    scheduledMinutes: stockReminderMinutes,
    scheduledDayKey: dayKey,
    title: `Заканчивается ${medicationTitle(course)}`,
    body:
      daysLeft !== null && daysLeft > 0
        ? `Осталось около ${formatStock(Math.min(course.stockQuantity, threshold))}${unit} – примерно на ${daysLeft} дн. Пора купить новую упаковку.`
        : 'Пора купить новую упаковку.',
    trigger: { kind: 'date', date },
  };
}

export function buildNotificationPlan(
  courses: MedicationCourse[],
  now = new Date(),
  options: NotificationPlanOptions | number = {},
): MedicationNotificationJob[] {
  const settings: NotificationPlanOptions =
    typeof options === 'number' ? { horizonDays: options } : options;
  const horizonDays = settings.horizonDays ?? defaultHorizonDays;
  const today = toLocalDayKey(now);
  const horizonDay = addDays(today, horizonDays);
  const recurring: MedicationNotificationJob[] = [];
  const dated: MedicationNotificationJob[] = [];

  for (const course of courses) {
    if (course.isPaused || (course.endDay && course.endDay < today)) continue;
    const schedule = courseSchedule(course);
    if (schedule.kind === 'asNeeded') continue;

    const times = [...course.scheduledTimes].sort(
      (left, right) => left.scheduledMinutes - right.scheduledMinutes,
    );
    const openEnded = course.startDay <= today && course.endDay === null;

    if (openEnded && schedule.kind === 'daily') {
      for (const time of times) {
        recurring.push(
          doseJob(course, time, 'daily', {
            kind: 'daily',
            hour: Math.floor(time.scheduledMinutes / 60),
            minute: time.scheduledMinutes % 60,
          }),
        );
      }
      continue;
    }

    if (openEnded && schedule.kind === 'weekdays') {
      for (const weekday of schedule.weekdays) {
        for (const time of times) {
          recurring.push(
            doseJob(course, time, `weekly-${weekday}`, {
              kind: 'weekly',
              weekday: isoToExpoWeekday(weekday),
              hour: Math.floor(time.scheduledMinutes / 60),
              minute: time.scheduledMinutes % 60,
            }),
          );
        }
      }
      continue;
    }

    const firstDay = laterDay(course.startDay, today);
    const lastDay = course.endDay ? earlierDay(course.endDay, horizonDay) : horizonDay;
    for (let dayKey = firstDay; dayKey <= lastDay; dayKey = addDays(dayKey, 1)) {
      if (!isScheduledOn(schedule, course.startDay, dayKey)) continue;
      for (const time of times) {
        const date = localDate(dayKey, time.scheduledMinutes);
        if (date.getTime() <= now.getTime()) continue;
        dated.push(doseJob(course, time, dayKey, { kind: 'date', date }, dayKey));
      }
    }
  }

  // Snoozed doses and repeats for doses that are still unanswered in the next day and a half.
  // Both come from recorded events, so every reconcile rebuilds them instead of dropping them.
  const repeats: MedicationNotificationJob[] = [];
  const repeatMinutes = settings.repeatMinutes ?? null;
  const windowEnd = now.getTime() + repeatWindowHours * 3_600_000;
  {
    for (let offset = -1; offset <= 2; offset += 1) {
      const dayKey = addDays(today, offset);
      const activeCourses = courses.filter(
        (course) =>
          isCourseActiveOn(course, dayKey) &&
          isScheduledOn(courseSchedule(course), course.startDay, dayKey),
      );
      const day = projectMedicationDay(
        activeCourses.flatMap((course) =>
          course.scheduledTimes.map((time) => ({
            id: time.id,
            medicationName: course.medicationName,
            dose: course.dose,
            scheduledMinutes: time.scheduledMinutes,
          })),
        ),
        settings.events ?? [],
        dayKey,
      );
      const answered = new Set(
        day.doses
          .filter(({ status }) => status === 'taken' || status === 'skipped')
          .map(({ id }) => id),
      );
      const snoozedDates = new Map<string, Date>();
      const undoneIds = new Set(
        (settings.events ?? [])
          .filter((event) => event.type === 'undone' && (!event.dayKey || event.dayKey === dayKey))
          .map((event) => (event.type === 'undone' ? event.targetEventId : '')),
      );
      for (const event of settings.events ?? []) {
        if (
          event.type !== 'postponed' ||
          undoneIds.has(event.id) ||
          (event.dayKey && event.dayKey !== dayKey)
        ) {
          continue;
        }
        const pressedAt = new Date(event.recordedAt);
        if (Number.isNaN(pressedAt.getTime())) continue;
        const candidate = new Date(pressedAt.getTime() + event.minutes * 60_000);
        const current = snoozedDates.get(event.doseId);
        if (!current || candidate.getTime() > current.getTime()) {
          snoozedDates.set(event.doseId, candidate);
        }
      }
      for (const course of activeCourses) {
        for (const time of course.scheduledTimes) {
          if (answered.has(time.id)) continue;
          const snoozeDate = snoozedDates.get(time.id);
          let firstRepeatAfter = now.getTime();
          if (snoozeDate !== undefined) {
            // The next repeat comes no sooner than a full repeat interval after the snooze.
            firstRepeatAfter = Math.max(
              firstRepeatAfter,
              snoozeDate.getTime() + Math.max(0, (repeatMinutes ?? 0) - 1) * 60_000,
            );
            if (snoozeDate.getTime() > now.getTime()) {
              repeats.push({
                id: snoozeNotificationId(course.id, time.id, dayKey),
                kind: 'repeat',
                courseId: course.id,
                doseId: time.id,
                scheduledMinutes: time.scheduledMinutes,
                scheduledDayKey: dayKey,
                title: `Вы просили напомнить: ${medicationTitle(course)}`,
                body: doseBody(course, time.scheduledMinutes, true),
                trigger: { kind: 'date', date: snoozeDate },
              });
            }
          }
          if (!repeatMinutes || repeatMinutes <= 0) continue;
          for (let index = 1; index <= repeatCount; index += 1) {
            const date = localDate(dayKey, time.scheduledMinutes + index * repeatMinutes);
            if (date.getTime() <= firstRepeatAfter || date.getTime() > windowEnd) continue;
            repeats.push({
              id: `pora:${course.id}:${time.id}:${dayKey}:repeat-${index}`,
              kind: 'repeat',
              courseId: course.id,
              doseId: time.id,
              scheduledMinutes: time.scheduledMinutes,
              scheduledDayKey: dayKey,
              title: `Не забудьте: ${medicationTitle(course)}`,
              body: `${doseBody(course, time.scheduledMinutes)}. Еще не отмечено`,
              trigger: { kind: 'date', date },
            });
          }
        }
      }
    }
  }

  const stock = courses
    .map((course) => stockJob(course, now))
    .filter((job): job is MedicationNotificationJob => job !== null);

  const byDate = (left: MedicationNotificationJob, right: MedicationNotificationJob) =>
    (left.trigger.kind === 'date' ? left.trigger.date.getTime() : 0) -
    (right.trigger.kind === 'date' ? right.trigger.date.getTime() : 0);
  const budget = Math.max(0, maxDatedJobs - recurring.length - repeats.length - stock.length);
  return [...recurring, ...dated.sort(byDate).slice(0, budget), ...repeats, ...stock];
}

/** Deterministic fingerprint of a job so reconciliation skips unchanged alarms. */
export function notificationJobSignature(job: MedicationNotificationJob): string {
  const triggerKey =
    job.trigger.kind === 'daily'
      ? `d:${job.trigger.hour}:${job.trigger.minute}`
      : job.trigger.kind === 'weekly'
        ? `w:${job.trigger.weekday}:${job.trigger.hour}:${job.trigger.minute}`
        : `t:${Math.floor(job.trigger.date.getTime() / 1000)}`;
  return `${job.kind}|${triggerKey}|${job.title}|${job.body}`;
}
