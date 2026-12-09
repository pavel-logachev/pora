import { toLocalDayKey } from './localDay';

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
  displayMinutes: number;
  status: DoseStatus;
  /** When the dose was marked taken or skipped (ISO), for «Принято в 08:12». */
  answeredAt?: string;
}

export interface MedicationDayProjection {
  completedCount: number;
  skippedCount: number;
  doses: MedicationDoseProjection[];
  nextDose?: MedicationDoseProjection;
}

export function projectMedicationDay(
  plan: MedicationPlanItem[],
  events: MedicationEvent[],
  dayKey?: string,
): MedicationDayProjection {
  const scopedEvents = dayKey
    ? events.filter((event) => !event.dayKey || event.dayKey === dayKey)
    : events;
  const undoneEventIds = new Set(
    scopedEvents
      .filter((event): event is UndoneMedicationEvent => event.type === 'undone')
      .map(({ targetEventId }) => targetEventId),
  );
  const activeEvents = scopedEvents.filter(
    (
      event,
    ): event is
      | TakenMedicationEvent
      | SkippedMedicationEvent
      | PostponedMedicationEvent =>
      event.type !== 'undone' && !undoneEventIds.has(event.id),
  );
  const terminalStatusByDose = new Map<string, 'taken' | 'skipped'>();
  const answeredAtByDose = new Map<string, string>();
  const postponementsByDose = new Map<string, PostponedMedicationEvent[]>();
  for (const event of activeEvents) {
    if (event.type === 'taken' || event.type === 'skipped') {
      terminalStatusByDose.set(event.doseId, event.type);
      answeredAtByDose.set(event.doseId, event.recordedAt);
    } else {
      postponementsByDose.set(event.doseId, [
        ...(postponementsByDose.get(event.doseId) ?? []),
        event,
      ]);
    }
  }
  // A postponement counts from the moment it was pressed: «+10 мин» at 20:15 means 20:25,
  // even if the dose was planned for 20:00.
  function postponedUntil(scheduledMinutes: number, postponements: PostponedMedicationEvent[]) {
    let until = scheduledMinutes;
    for (const event of postponements) {
      const pressed = new Date(event.recordedAt);
      const pressedMinutes =
        !dayKey || toLocalDayKey(pressed) === dayKey
          ? pressed.getHours() * 60 + pressed.getMinutes()
          : scheduledMinutes;
      until = Math.max(until + event.minutes, pressedMinutes + event.minutes);
    }
    return Math.min(until, 24 * 60 - 1);
  }
  let dueAssigned = false;

  const doses = plan.map((item) => {
    const terminalStatus = terminalStatusByDose.get(item.id);
    const postponements = postponementsByDose.get(item.id) ?? [];
    const status: DoseStatus = terminalStatus
      ? terminalStatus
      : postponements.length > 0
        ? 'postponed'
        : !dueAssigned
          ? 'due'
          : 'upcoming';

    if (!terminalStatus && !dueAssigned) {
      dueAssigned = true;
    }

    return {
      ...item,
      displayMinutes:
        postponements.length > 0 && !terminalStatus
          ? postponedUntil(item.scheduledMinutes, postponements)
          : item.scheduledMinutes,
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
    nextDose: doses.find(({ status }) => status === 'due' || status === 'postponed'),
  };
}
