/**
 * How a course repeats across days. Times of day live separately in `scheduledTimes`; the schedule only decides
 * whether a given calendar day has doses at all.
 *
 * - `daily` – every day of the course.
 * - `weekdays` – only the listed ISO weekdays (1 = Monday … 7 = Sunday).
 * - `interval` – every N days counted from the start day (N = 2 means every other day).
 * - `cycle` – N days on, M days off, repeating from the start day (for example 21/7).
 * - `asNeeded` – no fixed times; the person records each intake when it happens.
 */
export type CourseSchedule =
  | { kind: 'daily' }
  | { kind: 'weekdays'; weekdays: number[] }
  | { kind: 'interval'; everyDays: number }
  | { kind: 'cycle'; onDays: number; offDays: number }
  | { kind: 'asNeeded' };

export const dailySchedule: CourseSchedule = { kind: 'daily' };

const weekdayShort = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'];

function dayNumber(dayKey: string): number {
  const [year, month, day] = dayKey.split('-').map(Number);
  return Math.round(Date.UTC(year, month - 1, day) / 86_400_000);
}

/** ISO weekday of a day key: 1 = Monday … 7 = Sunday. */
export function isoWeekday(dayKey: string): number {
  // 1970-01-01 was a Thursday (ISO 4).
  return ((((dayNumber(dayKey) + 3) % 7) + 7) % 7) + 1;
}

export function daysBetween(fromDayKey: string, toDayKey: string): number {
  return dayNumber(toDayKey) - dayNumber(fromDayKey);
}

export function normalizeSchedule(value: unknown): CourseSchedule {
  if (!value || typeof value !== 'object') return dailySchedule;
  const candidate = value as Record<string, unknown>;
  switch (candidate.kind) {
    case 'weekdays': {
      const weekdays = Array.isArray(candidate.weekdays)
        ? [...new Set(candidate.weekdays.map(Number))]
            .filter((day) => Number.isInteger(day) && day >= 1 && day <= 7)
            .sort((left, right) => left - right)
        : [];
      if (weekdays.length === 0 || weekdays.length === 7) return dailySchedule;
      return { kind: 'weekdays', weekdays };
    }
    case 'interval': {
      const everyDays = Math.floor(Number(candidate.everyDays));
      if (!Number.isFinite(everyDays) || everyDays <= 1) return dailySchedule;
      return { kind: 'interval', everyDays: Math.min(everyDays, 365) };
    }
    case 'cycle': {
      const onDays = Math.floor(Number(candidate.onDays));
      const offDays = Math.floor(Number(candidate.offDays));
      if (!Number.isFinite(onDays) || onDays < 1) return dailySchedule;
      if (!Number.isFinite(offDays) || offDays < 1) return dailySchedule;
      return { kind: 'cycle', onDays: Math.min(onDays, 365), offDays: Math.min(offDays, 365) };
    }
    case 'asNeeded':
      return { kind: 'asNeeded' };
    default:
      return dailySchedule;
  }
}

/** Whether a course with this schedule has fixed doses on `dayKey`. `asNeeded` never does. */
export function isScheduledOn(
  schedule: CourseSchedule,
  startDay: string,
  dayKey: string,
): boolean {
  const offset = daysBetween(startDay, dayKey);
  if (offset < 0) return false;
  switch (schedule.kind) {
    case 'daily':
      return true;
    case 'weekdays':
      return schedule.weekdays.includes(isoWeekday(dayKey));
    case 'interval':
      return offset % schedule.everyDays === 0;
    case 'cycle':
      return offset % (schedule.onDays + schedule.offDays) < schedule.onDays;
    case 'asNeeded':
      return false;
  }
}

/** Average share of days that have doses, used to estimate how long the stock will last. */
export function scheduleDensity(schedule: CourseSchedule): number {
  switch (schedule.kind) {
    case 'daily':
      return 1;
    case 'weekdays':
      return schedule.weekdays.length / 7;
    case 'interval':
      return 1 / schedule.everyDays;
    case 'cycle':
      return schedule.onDays / (schedule.onDays + schedule.offDays);
    case 'asNeeded':
      return 0;
  }
}

function pluralDays(count: number) {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return 'день';
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'дня';
  return 'дней';
}

export function describeSchedule(schedule: CourseSchedule): string {
  switch (schedule.kind) {
    case 'daily':
      return 'Каждый день';
    case 'weekdays': {
      const days = schedule.weekdays;
      if (days.join() === '1,2,3,4,5') return 'По будням';
      if (days.join() === '6,7') return 'По выходным';
      return days.map((day) => weekdayShort[day - 1]).join(', ');
    }
    case 'interval':
      return schedule.everyDays === 2
        ? 'Через день'
        : `Раз в ${schedule.everyDays} ${pluralDays(schedule.everyDays)}`;
    case 'cycle':
      return `${schedule.onDays} ${pluralDays(schedule.onDays)} прием, ${schedule.offDays} ${pluralDays(schedule.offDays)} перерыв`;
    case 'asNeeded':
      return 'По необходимости';
  }
}

export { pluralDays };
