import {
  courseSchedule,
  isCourseActiveOn,
  projectPlanFromCourses,
  type MedicationCourse,
} from './medicationCourse';
import { toLocalDayKey } from './localDay';
import {
  asNeededDoseId,
  projectMedicationDay,
  type MedicationEvent,
  type TakenMedicationEvent,
} from './medicationDay';
import { stockDaysLeft } from './stock';

/**
 * - `done` – every planned dose of a past day or today is taken;
 * - `partial` – some doses are taken or skipped, others are not;
 * - `missed` – a past day where nothing was taken;
 * - `open` – today with doses still ahead;
 * - `none` – nothing was planned, or the day is in the future.
 */
export type DayMark = 'done' | 'partial' | 'missed' | 'open' | 'none';

export interface DaySummary {
  dayKey: string;
  planned: number;
  taken: number;
  skipped: number;
  mark: DayMark;
}

export function summarizeDay(
  courses: MedicationCourse[],
  events: MedicationEvent[],
  dayKey: string,
  todayKey: string,
): DaySummary {
  const plan = projectPlanFromCourses(courses, dayKey);
  if (plan.length === 0 || dayKey > todayKey) {
    return { dayKey, planned: plan.length, taken: 0, skipped: 0, mark: 'none' };
  }
  const day = projectMedicationDay(plan, events, dayKey);
  const answered = day.completedCount + day.skippedCount;
  let mark: DayMark;
  if (day.completedCount === plan.length) mark = 'done';
  else if (dayKey === todayKey) mark = answered > 0 ? 'partial' : 'open';
  else mark = day.completedCount === 0 && day.skippedCount === 0 ? 'missed' : 'partial';
  return {
    dayKey,
    planned: plan.length,
    taken: day.completedCount,
    skipped: day.skippedCount,
    mark,
  };
}

export function shiftDay(dayKey: string, days: number): string {
  const [year, month, day] = dayKey.split('-').map(Number);
  const date = new Date(year, month - 1, day, 12);
  date.setDate(date.getDate() + days);
  return toLocalDayKey(date);
}

export interface AdherenceSummary {
  /** Days with at least one planned dose, today excluded while it is still open. */
  days: number;
  planned: number;
  taken: number;
  skipped: number;
  /** Share of planned doses that were taken, 0…1, or null when nothing was planned. */
  rate: number | null;
  /** Fully completed days in a row, counting back from today (or yesterday if today is still open). */
  streak: number;
}

export function summarizeAdherence(
  courses: MedicationCourse[],
  events: MedicationEvent[],
  todayKey: string,
  periodDays: number,
): AdherenceSummary {
  let planned = 0;
  let taken = 0;
  let skipped = 0;
  let days = 0;
  for (let offset = 0; offset < periodDays; offset += 1) {
    const summary = summarizeDay(courses, events, shiftDay(todayKey, -offset), todayKey);
    if (summary.planned === 0) continue;
    // Today counts only for what is already answered, so an early morning does not look like a failure.
    if (offset === 0 && summary.mark !== 'done') {
      planned += summary.taken + summary.skipped;
      taken += summary.taken;
      skipped += summary.skipped;
      if (summary.taken + summary.skipped > 0) days += 1;
      continue;
    }
    days += 1;
    planned += summary.planned;
    taken += summary.taken;
    skipped += summary.skipped;
  }

  let streak = 0;
  for (let offset = 0; offset < 366; offset += 1) {
    const summary = summarizeDay(courses, events, shiftDay(todayKey, -offset), todayKey);
    if (summary.planned === 0) {
      // A day without doses (every other day, a cycle break) does not break the streak,
      // but the streak cannot stretch back before the first course.
      if (!courses.some((course) => course.startDay <= shiftDay(todayKey, -offset))) break;
      continue;
    }
    if (summary.mark === 'done') streak += 1;
    else if (offset === 0) continue;
    else break;
  }

  return {
    days,
    planned,
    taken,
    skipped,
    rate: planned > 0 ? taken / planned : null,
    streak,
  };
}

export interface AsNeededEntry {
  course: MedicationCourse;
  takenToday: TakenMedicationEvent[];
}

export function asNeededForDay(
  courses: MedicationCourse[],
  events: MedicationEvent[],
  dayKey: string,
): AsNeededEntry[] {
  const undone = new Set(
    events.flatMap((event) => (event.type === 'undone' ? [event.targetEventId] : [])),
  );
  return courses
    .filter(
      (course) =>
        courseSchedule(course).kind === 'asNeeded' && isCourseActiveOn(course, dayKey),
    )
    .map((course) => ({
      course,
      takenToday: events.filter(
        (event): event is TakenMedicationEvent =>
          event.type === 'taken' &&
          event.doseId === asNeededDoseId(course.id) &&
          event.dayKey === dayKey &&
          !undone.has(event.id),
      ),
    }));
}

export interface LowStockEntry {
  course: MedicationCourse;
  daysLeft: number | null;
}

/** Active courses whose stock is at or below the threshold, the most urgent first. */
export function lowStockCourses(courses: MedicationCourse[], todayKey: string): LowStockEntry[] {
  return courses
    .filter(
      (course) =>
        !course.isPaused &&
        (!course.endDay || course.endDay >= todayKey) &&
        course.stockQuantity !== null &&
        course.lowStockThreshold !== null &&
        course.stockQuantity <= course.lowStockThreshold,
    )
    .map((course) => ({
      course,
      daysLeft: stockDaysLeft({
        dose: course.dose,
        schedule: courseSchedule(course),
        timesPerDay: course.scheduledTimes.length,
        stockQuantity: course.stockQuantity,
      }),
    }))
    .sort((left, right) => (left.course.stockQuantity ?? 0) - (right.course.stockQuantity ?? 0));
}
