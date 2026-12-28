import { localTime, shiftDay, toLocalDayKey } from './localDay';

export type DoseStatus = 'taken' | 'skipped' | 'due' | 'postponed' | 'upcoming';

export interface MedicationPlanItem {
  id: string;
  courseId?: string;
  medicationName: string;
  strength?: string;
  dose: string;
  scheduledMinutes: number;
  foodRelation?: string;
}

export interface MedicationEventSnapshot {
  medicationName?: string;
  strength?: string;
  dose?: string;
  courseId?: string;
  /** How much the stock changed with this event (negative for an intake). Undo restores it. */
  stockDelta?: number;
}

/** Dose id used for intakes of an «as needed» course: it has no fixed times. */
export function asNeededDoseId(courseId: string) {
  return `as-needed:${courseId}`;
}

export interface TakenMedicationEvent extends MedicationEventSnapshot {
  id: string;
  type: 'taken';
  doseId: string;
  dayKey?: string;
  recordedAt: string;
  /** When the dose was actually taken, if the person marked it later. Defaults to recordedAt. */
  takenAt?: string;
}

export interface PostponedMedicationEvent extends MedicationEventSnapshot {
  id: string;
  type: 'postponed';
  doseId: string;
  dayKey?: string;
  recordedAt: string;
  minutes: number;
}

export interface SkippedMedicationEvent extends MedicationEventSnapshot {
  id: string;
  type: 'skipped';
  doseId: string;
  dayKey?: string;
  recordedAt: string;
}

export interface UndoneMedicationEvent {
  id: string;
  type: 'undone';
  targetEventId: string;
  dayKey?: string;
  recordedAt: string;
}

export type MedicationEvent =
  | TakenMedicationEvent
  | SkippedMedicationEvent
  | PostponedMedicationEvent
  | UndoneMedicationEvent;

export interface MedicationDoseProjection extends MedicationPlanItem {
  /** The day the dose belongs to. After midnight it can still be about yesterday's. */
  dayKey?: string;
  displayMinutes: number;
  status: DoseStatus;
  /** When the dose was marked taken or skipped (ISO), for «Принято в 08:12». */
  answeredAt?: string;
}

export interface MedicationDayProjection {
  completedCount: number;
  skippedCount: number;
  doses: MedicationDoseProjection[];
}

/** An undo names its target by id, so it counts on whatever day it was pressed, midnight included. */
export function undoneEventIds(events: MedicationEvent[]): Set<string> {
  return new Set(
    events.flatMap((event) => (event.type === 'undone' ? [event.targetEventId] : [])),
  );
}

/** Doses of `dayKey` whose latest answer – taken or skipped – has not been undone. */
export function answeredDoseIds(events: MedicationEvent[], dayKey: string): Set<string> {
  const undone = undoneEventIds(events);
  return new Set(
    events.flatMap((event) =>
      (event.type === 'taken' || event.type === 'skipped') &&
      (!event.dayKey || event.dayKey === dayKey) &&
      !undone.has(event.id)
        ? [event.doseId]
        : [],
    ),
  );
}

/**
 * When the postponed dose comes back. The screen, the alarm and the plan all take it from here. The latest
 * press decides, counted from its own moment: «+10 мин» at 09:03 means 09:13, however many came before.
 * Pressed ahead of time it counts from the plan: a 09:00 dose postponed at 08:40 comes at 09:10.
 */
export function postponedUntil(
  events: MedicationEvent[],
  dose: { id: string; scheduledMinutes: number },
  dayKey?: string,
): Date | null {
  const undone = undoneEventIds(events);
  const latest = events
    .filter(
      (event): event is PostponedMedicationEvent =>
        event.type === 'postponed' &&
        event.doseId === dose.id &&
        (!dayKey || !event.dayKey || event.dayKey === dayKey) &&
        !undone.has(event.id) &&
        !Number.isNaN(Date.parse(event.recordedAt)),
    )
    .reduce<PostponedMedicationEvent | null>(
      (last, event) =>
        last && Date.parse(last.recordedAt) > Date.parse(event.recordedAt) ? last : event,
      null,
    );
  if (!latest) return null;
  const pressedAt = new Date(latest.recordedAt);
  const planned = localTime(latest.dayKey ?? toLocalDayKey(pressedAt), dose.scheduledMinutes);
  return new Date(Math.max(pressedAt.getTime(), planned.getTime()) + latest.minutes * 60_000);
}

/** Minutes from the start of `dayKey`; past midnight they go on from 24:00, so 00:05 stays later than 23:55. */
function minutesOfDay(date: Date, dayKey = toLocalDayKey(date)) {
  const minutes = date.getHours() * 60 + date.getMinutes();
  return toLocalDayKey(date) > dayKey ? minutes + 24 * 60 : minutes;
}

export function projectMedicationDay(
  plan: MedicationPlanItem[],
  events: MedicationEvent[],
  dayKey?: string,
): MedicationDayProjection {
  const scopedEvents = dayKey
    ? events.filter((event) => !event.dayKey || event.dayKey === dayKey)
    : events;
  const undone = undoneEventIds(events);
  const terminalStatusByDose = new Map<string, 'taken' | 'skipped'>();
  const answeredAtByDose = new Map<string, string>();
  for (const event of scopedEvents) {
    if ((event.type === 'taken' || event.type === 'skipped') && !undone.has(event.id)) {
      terminalStatusByDose.set(event.doseId, event.type);
      answeredAtByDose.set(event.doseId, event.recordedAt);
    }
  }
  let dueAssigned = false;

  const doses = plan.map((item) => {
    const terminalStatus = terminalStatusByDose.get(item.id);
    const until = terminalStatus ? null : postponedUntil(events, item, dayKey);
    const status: DoseStatus = terminalStatus
      ? terminalStatus
      : until
        ? 'postponed'
        : !dueAssigned
          ? 'due'
          : 'upcoming';

    if (!terminalStatus && !dueAssigned) {
      dueAssigned = true;
    }

    return {
      ...item,
      ...(dayKey ? { dayKey } : {}),
      displayMinutes: until ? minutesOfDay(until, dayKey) : item.scheduledMinutes,
      status,
      ...(terminalStatus ? { answeredAt: answeredAtByDose.get(item.id) } : {}),
    };
  });
  const completedCount = doses.filter(({ status }) => status === 'taken').length;
  const skippedCount = doses.filter(({ status }) => status === 'skipped').length;

  return {
    completedCount,
    skippedCount,
    doses,
  };
}

/** Half an hour on both sides of a dose it can be marked in one touch. After that it is overdue. */
export const doseWindowMinutes = 30;

export type DosePhase = 'ahead' | 'due' | 'overdue';

/** `BoardDose.phase` in DoseBoard.kt. Both times are minutes from the start of the same day. */
export function dosePhase({ displayMinutes }: { displayMinutes: number }, currentMinutes: number): DosePhase {
  if (currentMinutes < displayMinutes - doseWindowMinutes) return 'ahead';
  return currentMinutes > displayMinutes + doseWindowMinutes ? 'overdue' : 'due';
}

/** Doses of a day without an answer, their time counted in minutes from the start of today. */
export function unansweredDoses(
  plan: MedicationPlanItem[],
  events: MedicationEvent[],
  now: Date,
  /** -1 for yesterday, 1 for tomorrow. */
  dayOffset = 0,
): MedicationDoseProjection[] {
  return projectMedicationDay(plan, events, shiftDay(toLocalDayKey(now), dayOffset))
    .doses.filter(({ status }) => status !== 'taken' && status !== 'skipped')
    .map((dose) => ({ ...dose, displayMinutes: dose.displayMinutes + dayOffset * 24 * 60 }));
}

/**
 * The dose the «Сегодня» card and the home screen widget are about, the same one at any moment: a person who
 * sees two different doses offered cannot tell which one they are marking. What is due now goes before what
 * was missed earlier: in the evening «Принял» must not land on the forgotten morning dose. Of the missed ones
 * it is the last, of the coming ones the first. A late evening dose stays after midnight until its time is out.
 *
 * `DoseBoard.nearest` in Kotlin does the same, both are held to `nearest` in contract/doseWidget.json.
 */
export function nearestDose(
  planOf: (dayKey: string) => MedicationPlanItem[],
  events: MedicationEvent[],
  now: Date,
): MedicationDoseProjection | undefined {
  const today = toLocalDayKey(now);
  const currentMinutes = now.getHours() * 60 + now.getMinutes();
  const inPhase = (phase: DosePhase, doses: MedicationDoseProjection[]) =>
    doses.filter((dose) => dosePhase(dose, currentMinutes) === phase);
  const first = (doses: MedicationDoseProjection[], sign: 1 | -1 = 1) =>
    doses.reduce<MedicationDoseProjection | undefined>(
      (best, dose) =>
        best && sign * best.displayMinutes <= sign * dose.displayMinutes ? best : dose,
      undefined,
    );

  const open = unansweredDoses(planOf(today), events, now);
  const late = unansweredDoses(planOf(shiftDay(today, -1)), events, now, -1);
  return (
    first(inPhase('due', [...late, ...open])) ??
    first(inPhase('overdue', open), -1) ??
    first(inPhase('ahead', [...late, ...open]))
  );
}
