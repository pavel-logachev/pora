import { shiftDay, toLocalDayKey } from './localDay';
import { projectPlanFromCourses, type MedicationCourse } from './medicationCourse';
import { dosePhase, undoneEventIds, unansweredDoses, type MedicationEvent } from './medicationDay';

/** Days with an intake after which a person can tell whether the app helps. */
const daysToJudge = 7;
/** Whether this is the moment to ask for a rating: a week of intakes behind and no dose waiting for an answer. */
export function isRatingDue(courses: MedicationCourse[], events: MedicationEvent[], now: Date): boolean {
  const undone = undoneEventIds(events);
  const daysTaken = new Set(
    events.flatMap((event) =>
      event.type === 'taken' && !undone.has(event.id)
        ? [event.dayKey ?? toLocalDayKey(new Date(event.recordedAt))]
        : [],
    ),
  );
  if (daysTaken.size < daysToJudge) return false;

  const today = toLocalDayKey(now);
  const currentMinutes = now.getHours() * 60 + now.getMinutes();
  const waiting = (dayOffset: number) =>
    unansweredDoses(
      projectPlanFromCourses(courses, shiftDay(today, dayOffset)),
      events,
      now,
      dayOffset,
    ).map((dose) => dosePhase(dose, currentMinutes));
  // Midnight does not make a moment calm: a dose at 23:50 or at 00:10 is near on both sides of it. What was
  // missed yesterday is history.
  return (
    waiting(-1).every((phase) => phase !== 'due') &&
    [...waiting(0), ...waiting(1)].every((phase) => phase === 'ahead')
  );
}
