import { isRatingDue } from './ratingOffer';
import type { MedicationCourse } from './medicationCourse';
import type { MedicationEvent } from './medicationDay';

const course: MedicationCourse = {
  id: 'c',
  medicationId: 'm',
  medicationName: 'Золофт',
  dose: '1 таблетка',
  startDay: '2026-12-01',
  endDay: null,
  isPaused: false,
  scheduledTimes: [
    { id: 'morning', scheduledMinutes: 540 },
    { id: 'evening', scheduledMinutes: 1260 },
  ],
  stockQuantity: null,
  stockUnit: null,
  lowStockThreshold: null,
  createdAt: '2026-12-01T06:00:00.000Z',
  updatedAt: '2026-12-01T06:00:00.000Z',
};
const at = (hours: number, minutes = 0) => new Date(2026, 11, 28, hours, minutes);

const answer = (type: 'taken' | 'skipped', day: number, doseId = 'morning'): MedicationEvent => ({
  id: `${type}-${day}-${doseId}`,
  type,
  doseId,
  dayKey: `2026-12-${day}`,
  recordedAt: new Date(2026, 11, day, 9).toISOString(),
});
const undo = (target: MedicationEvent): MedicationEvent => ({
  id: `undo-${target.id}`,
  type: 'undone',
  targetEventId: target.id,
  recordedAt: target.recordedAt,
});
/** Taken every morning, today included. */
const mornings = (days: number) => Array.from({ length: days }, (_, index) => answer('taken', 28 - index));

describe('the moment to ask for a rating', () => {
  it('comes after seven days with an intake', () => {
    expect(isRatingDue([course], mornings(6), at(12))).toBe(false);
    expect(isRatingDue([course], mornings(7), at(12))).toBe(true);
  });

  it('counts days, not intakes, and leaves out skipped and undone ones', () => {
    const six = mornings(6);
    const evenings = [24, 25, 26, 27].map((day) => answer('taken', day, 'evening'));
    expect(isRatingDue([course], [...six, ...evenings], at(12))).toBe(false);
    expect(isRatingDue([course], [...six, answer('skipped', 20)], at(12))).toBe(false);
    const undone = answer('taken', 20);
    expect(isRatingDue([course], [...six, undone, undo(undone)], at(12))).toBe(false);
  });

  it.each([
    ['the morning dose is overdue', mornings(8).slice(1), at(12), false],
    ['the evening dose is due in ten minutes', mornings(7), at(20, 50), false],
    ['the evening dose is still far away', mornings(7), at(20, 29), true],
    ['the evening dose is skipped', [...mornings(7), answer('skipped', 28, 'evening')], at(22), true],
  ])('waits for a calm one: %s', (_name, events, now, expected) => {
    expect(isRatingDue([course], events, now)).toBe(expected);
  });

  it.each([
    ['ten minutes before a dose at 00:05', 5, at(23, 55), false],
    ['an hour before it', 5, at(23, 4), true],
    ['while yesterday’s late dose can still be marked', 1430, new Date(2026, 11, 29, 0, 20), false],
    ['when its time is out', 1430, new Date(2026, 11, 29, 0, 21), true],
  ])('midnight does not make the moment calm: %s', (_name, minutes, now, expected) => {
    const night = { ...course, scheduledTimes: [{ id: 'morning', scheduledMinutes: minutes }] };
    const taken = Array.from({ length: 7 }, (_, index) => answer('taken', 27 - index));
    // The one at 00:05 is taken today already, the one at 23:50 is not.
    const events = minutes === 5 ? [...taken, answer('taken', 28)] : taken;
    expect(isRatingDue([night], events, now)).toBe(expected);
  });

  it('does not ask about a postponed dose either', () => {
    const postponed: MedicationEvent = {
      id: 'later',
      type: 'postponed',
      doseId: 'evening',
      dayKey: '2026-12-28',
      recordedAt: at(21).toISOString(),
      minutes: 60,
    };
    expect(isRatingDue([course], [...mornings(7), postponed], at(21, 5))).toBe(true);
    expect(isRatingDue([course], [...mornings(7), postponed], at(21, 40))).toBe(false);
  });
});
