import { isScheduledOn, scheduleDensity } from '../domain/courseSchedule';
import {
  courseSchedule,
  isCourseActiveOn,
  type MedicationCourse,
} from '../domain/medicationCourse';
import { localTime, toLocalDayKey } from '../domain/localDay';
import { answeredDoseIds, postponedUntil, type MedicationEvent } from '../domain/medicationDay';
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
  /** What a `dose` job needs to set up its repeats by itself while the app stays closed, see ReminderChain.kt. */
  repeat?: ReminderRepeat;
}

export interface ReminderRepeat {
  minutes: number;
  title: string;
  body: string;
}

/** What a reminder carries along: enough to answer it, and to go on reminding, without the app. */
export interface MedicationNotificationData extends Record<string, unknown> {
  source: 'pora-medication-reminder';
  courseId: string;
  doseId: string;
  scheduledMinutes: number;
  scheduledDayKey?: string;
  /** `stock` reminders have no intake buttons. Missing in reminders scheduled by 1.x. */
  kind?: MedicationNotificationKind;
  repeat?: ReminderRepeat;
  /** Fingerprint of trigger + copy so reconciliation leaves unchanged alarms untouched. */
  planSig?: string;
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
const defaultRepeatMinutes = 15;

/** Stored value of the «repeat» setting: nothing saved means the default, «0» means repeats are off. */
export function parseRepeatMinutes(stored: string | null): number | null {
  if (stored === null) return defaultRepeatMinutes;
  const minutes = Number(stored);
  return Number.isFinite(minutes) && minutes > 0 ? minutes : null;
}

function earlierDay(left: string, right: string) {
  return left < right ? left : right;
}

function laterDay(left: string, right: string) {
  return left > right ? left : right;
}

export function addDays(dayKey: string, days: number) {
  const date = localTime(dayKey);
  date.setDate(date.getDate() + days);
  return toLocalDayKey(date);
}

/** One id per snoozed dose and day: scheduling it again replaces the earlier snooze. */
export function snoozeNotificationId(courseId: string, doseId: string, dayKey: string) {
  return `pora:${courseId}:${doseId}:${dayKey}:snooze`;
}

function repeatNotificationId(courseId: string, doseId: string, dayKey: string, index: number) {
  return `pora:${courseId}:${doseId}:${dayKey}:repeat-${index}`;
}

/** A repeat or a snooze: it only makes sense while its dose is unanswered. */
export function isFollowUpNotificationId(identifier: string) {
  return /:(repeat-\d+|snooze)$/.test(identifier);
}

/** What is known about a dose of one day. Android checks it right before a reminder would appear. */
export interface DoseAnswer {
  doseId: string;
  dayKey: string;
  /** `open` takes back an earlier answer: the dose reminds again. */
  state: 'answered' | 'postponed' | 'open';
  /** For `postponed`: earlier reminders stay silent until this moment (epoch, ms), and the widget shows it. */
  until?: number;
}

/** Answers that can still concern an alarm: yesterday's late doses go on after midnight. */
export function currentAnswers(
  courses: MedicationCourse[],
  events: MedicationEvent[],
  now = new Date(),
): DoseAnswer[] {
  const today = toLocalDayKey(now);
  return [addDays(today, -1), today, addDays(today, 1)].flatMap((dayKey) => {
    const answered = answeredDoseIds(events, dayKey);
    return courses
      .flatMap(({ scheduledTimes }) => scheduledTimes)
      .flatMap((time): DoseAnswer[] => {
        if (answered.has(time.id)) return [{ doseId: time.id, dayKey, state: 'answered' }];
        const until = postponedUntil(events, time, dayKey)?.getTime();
        return until === undefined ? [] : [{ doseId: time.id, dayKey, state: 'postponed', until }];
      });
  });
}

/**
 * Every alarm that belongs to one dose of one day. Known without asking the system what is scheduled, so
 * they can be cancelled in the same moment the dose is answered. The recurring reminder is not here: it
 * also serves the following days.
 */
export function doseDayNotificationIds(courseId: string, doseId: string, dayKey: string) {
  return [
    ...Array.from({ length: repeatCount }, (_, index) =>
      repeatNotificationId(courseId, doseId, dayKey, index + 1),
    ),
    snoozeNotificationId(courseId, doseId, dayKey),
    `pora:${courseId}:${doseId}:${dayKey}`,
  ];
}

/**
 * The day a delivered reminder is about. A recurring reminder carries no day of its own, so it is the day
 * of delivery – unless a late evening dose was delivered after midnight. Half a day of slack keeps a
 * time zone change on the road from moving a morning dose to yesterday.
 */
export function reminderDayKey(
  data: { scheduledDayKey?: unknown; scheduledMinutes?: unknown },
  deliveredAt: Date,
) {
  if (typeof data.scheduledDayKey === 'string') return data.scheduledDayKey;
  const deliveredDay = toLocalDayKey(deliveredAt);
  const deliveredMinutes = deliveredAt.getHours() * 60 + deliveredAt.getMinutes();
  return typeof data.scheduledMinutes === 'number' &&
    data.scheduledMinutes - deliveredMinutes > 12 * 60
    ? addDays(deliveredDay, -1)
    : deliveredDay;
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
  repeatMinutes: number | null,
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
    ...(repeatMinutes ? { repeat: repeatOf(course, time, repeatMinutes) } : {}),
  };
}

function repeatOf(
  course: MedicationCourse,
  time: MedicationCourse['scheduledTimes'][number],
  minutes: number,
): ReminderRepeat {
  return {
    minutes,
    title: `Не забудьте: ${medicationTitle(course)}`,
    body: `${doseBody(course, time.scheduledMinutes)}. Еще не отмечено`,
  };
}

function weeklyJob(
  course: MedicationCourse,
  time: MedicationCourse['scheduledTimes'][number],
  weekday: number,
  repeatMinutes: number | null,
) {
  return doseJob(
    course,
    time,
    `weekly-${weekday}`,
    {
      kind: 'weekly',
      weekday: isoToExpoWeekday(weekday),
      hour: Math.floor(time.scheduledMinutes / 60),
      minute: time.scheduledMinutes % 60,
    },
    repeatMinutes,
  );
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
  let date = localTime(dayKey, stockReminderMinutes);
  if (date.getTime() <= now.getTime()) {
    dayKey = addDays(dayKey, 1);
    date = localTime(dayKey, stockReminderMinutes);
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
  const events = settings.events ?? [];
  const repeatMinutes = settings.repeatMinutes && settings.repeatMinutes > 0 ? settings.repeatMinutes : null;
  const answeredToday = answeredDoseIds(events, today);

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
          doseJob(
            course,
            time,
            'daily',
            {
              kind: 'daily',
              hour: Math.floor(time.scheduledMinutes / 60),
              minute: time.scheduledMinutes % 60,
            },
            repeatMinutes,
          ),
        );
      }
      continue;
    }

    if (openEnded && schedule.kind === 'weekdays') {
      for (const weekday of schedule.weekdays) {
        for (const time of times) {
          recurring.push(weeklyJob(course, time, weekday, repeatMinutes));
        }
      }
      continue;
    }

    const firstDay = laterDay(course.startDay, today);
    const lastDay = course.endDay ? earlierDay(course.endDay, horizonDay) : horizonDay;
    for (let dayKey = firstDay; dayKey <= lastDay; dayKey = addDays(dayKey, 1)) {
      if (!isScheduledOn(schedule, course.startDay, dayKey)) continue;
      for (const time of times) {
        const date = localTime(dayKey, time.scheduledMinutes);
        if (date.getTime() <= now.getTime()) continue;
        if (dayKey === today && answeredToday.has(time.id)) continue;
        dated.push(doseJob(course, time, dayKey, { kind: 'date', date }, repeatMinutes, dayKey));
      }
    }
  }

  // Snoozed doses and repeats for doses that are still unanswered in the next day and a half.
  // Both come from recorded events, so every reconcile rebuilds them instead of dropping them. Later repeats are
  // set up by the reminders themselves, see ReminderChain.kt.
  const repeats: MedicationNotificationJob[] = [];
  const windowEnd = now.getTime() + repeatWindowHours * 3_600_000;
  {
    for (let offset = -1; offset <= 2; offset += 1) {
      const dayKey = addDays(today, offset);
      const activeCourses = courses.filter(
        (course) =>
          isCourseActiveOn(course, dayKey) &&
          isScheduledOn(courseSchedule(course), course.startDay, dayKey),
      );
      const answered = answeredDoseIds(events, dayKey);
      for (const course of activeCourses) {
        for (const time of course.scheduledTimes) {
          if (answered.has(time.id)) continue;
          const snoozeDate = postponedUntil(events, time, dayKey);
          let firstRepeatAfter = now.getTime();
          if (snoozeDate) {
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
          if (!repeatMinutes) continue;
          const { title, body } = repeatOf(course, time, repeatMinutes);
          for (let index = 1; index <= repeatCount; index += 1) {
            const date = localTime(dayKey, time.scheduledMinutes + index * repeatMinutes);
            if (date.getTime() <= firstRepeatAfter || date.getTime() > windowEnd) continue;
            repeats.push({
              id: repeatNotificationId(course.id, time.id, dayKey, index),
              kind: 'repeat',
              courseId: course.id,
              doseId: time.id,
              scheduledMinutes: time.scheduledMinutes,
              scheduledDayKey: dayKey,
              title,
              body,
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
  const repeatKey = job.repeat ? `|r:${job.repeat.minutes}` : '';
  return `${job.kind}|${triggerKey}|${job.title}|${job.body}${repeatKey}`;
}

export function notificationData(job: MedicationNotificationJob): MedicationNotificationData {
  return {
    source: 'pora-medication-reminder',
    courseId: job.courseId,
    doseId: job.doseId,
    scheduledMinutes: job.scheduledMinutes,
    ...(job.scheduledDayKey ? { scheduledDayKey: job.scheduledDayKey } : {}),
    kind: job.kind,
    ...(job.repeat ? { repeat: job.repeat } : {}),
    planSig: notificationJobSignature(job),
  };
}
