import contract from '../../modules/pora-device-settings/contract/doseWidget.json';
import { projectPlanFromCourses, type MedicationCourse } from './medicationCourse';
import {
  nearestDose,
  projectMedicationDay,
  type MedicationEvent,
  type MedicationPlanItem,
} from './medicationDay';

const plan: MedicationPlanItem[] = [
  {
    id: 'vitamin-d3-0730',
    medicationName: 'Витамин D3',
    dose: '1 капсула',
    scheduledMinutes: 7 * 60 + 30,
    foodRelation: 'после еды',
  },
  {
    id: 'telmisartan-0900',
    medicationName: 'Телмисартан',
    strength: '40 мг',
    dose: '1 таблетка',
    scheduledMinutes: 9 * 60,
    foodRelation: 'после завтрака',
  },
  {
    id: 'magnesium-2100',
    medicationName: 'Магний цитрат',
    dose: '2 капсулы',
    scheduledMinutes: 21 * 60,
    foodRelation: 'с едой',
  },
];

describe('projectMedicationDay', () => {
  it('marks the first unfinished dose as due and the rest as upcoming', () => {
    const day = projectMedicationDay(plan, []);

    expect(day.completedCount).toBe(0);
    expect(day.doses.map(({ status }) => status)).toEqual([
      'due',
      'upcoming',
      'upcoming',
    ]);
  });

  it('records a taken dose and advances the due state to the next dose', () => {
    const day = projectMedicationDay(plan, [
      {
        id: 'event-taken-vitamin',
        type: 'taken',
        doseId: 'vitamin-d3-0730',
        recordedAt: '2026-07-28T07:34:00.000Z',
      },
    ]);

    expect(day.completedCount).toBe(1);
    expect(day.doses.map(({ status }) => status)).toEqual([
      'taken',
      'due',
      'upcoming',
    ]);
  });

  it('postpones the current dose without changing its prescribed time', () => {
    const day = projectMedicationDay(plan, [
      {
        id: 'event-taken-vitamin',
        type: 'taken',
        doseId: 'vitamin-d3-0730',
        recordedAt: '2026-07-28T07:34:00.000Z',
      },
      {
        id: 'event-postpone-telmisartan',
        type: 'postponed',
        doseId: 'telmisartan-0900',
        recordedAt: new Date(2026, 6, 28, 9, 2, 0).toISOString(),
        minutes: 10,
      },
    ]);

    // Counted from the moment «+10 мин» was pressed: 09:02 + 10.
    expect(day.doses[1]).toMatchObject({
      scheduledMinutes: 9 * 60,
      displayMinutes: 9 * 60 + 12,
      status: 'postponed',
    });
  });

  it('skips a dose without counting it as taken and advances to the next dose', () => {
    const day = projectMedicationDay(plan, [
      {
        id: 'event-skip-vitamin',
        type: 'skipped',
        doseId: 'vitamin-d3-0730',
        recordedAt: '2026-07-28T07:45:00.000Z',
      },
    ]);

    expect(day.completedCount).toBe(0);
    expect(day.skippedCount).toBe(1);
    expect(day.doses.map(({ status }) => status)).toEqual([
      'skipped',
      'due',
      'upcoming',
    ]);
  });

  it('undoes a previously recorded action without deleting the history event', () => {
    const day = projectMedicationDay(plan, [
      {
        id: 'event-taken-vitamin',
        type: 'taken',
        doseId: 'vitamin-d3-0730',
        recordedAt: '2026-07-28T07:34:00.000Z',
      },
      {
        id: 'event-undo-vitamin',
        type: 'undone',
        targetEventId: 'event-taken-vitamin',
        recordedAt: '2026-07-28T07:35:00.000Z',
      },
    ]);

    expect(day.completedCount).toBe(0);
    expect(day.doses[0].status).toBe('due');
  });

  it('does not carry yesterday’s intake state into a new local day', () => {
    const day = projectMedicationDay(
      plan,
      [
        {
          id: 'event-taken-yesterday',
          type: 'taken',
          doseId: 'vitamin-d3-0730',
          dayKey: '2026-07-27',
          recordedAt: '2026-07-27T07:34:00.000Z',
        },
      ],
      '2026-07-28',
    );

    expect(day.completedCount).toBe(0);
  });

  it('undoes a mark although midnight has passed in between', () => {
    const events: MedicationEvent[] = [
      {
        id: 'taken',
        type: 'taken',
        doseId: 'magnesium-2100',
        dayKey: '2026-07-28',
        recordedAt: new Date(2026, 6, 28, 23, 59, 58).toISOString(),
      },
      // Records like this one were written before: the undo carries the day it was pressed on.
      {
        id: 'undo',
        type: 'undone',
        targetEventId: 'taken',
        dayKey: '2026-07-29',
        recordedAt: new Date(2026, 6, 29, 0, 0, 1).toISOString(),
      },
    ];
    expect(projectMedicationDay(plan, events, '2026-07-28').completedCount).toBe(0);
  });

  it.each([
    ['pressed twice', [[9, 2, 10], [9, 3, 10]], '09:13'],
    ['an hour, then ten minutes instead', [[9, 2, 60], [9, 5, 10]], '09:15'],
    ['ahead of the plan', [[8, 40, 10]], '09:10'],
    ['over midnight', [[23, 55, 10]], '24:05'],
  ])('shows when a postponed dose comes back: %s', (_case, presses, expected) => {
    const events = presses.map(
      ([hours, minutes, by], index): MedicationEvent => ({
        id: `postponed-${index}`,
        type: 'postponed',
        doseId: 'telmisartan-0900',
        dayKey: '2026-07-28',
        recordedAt: new Date(2026, 6, 28, hours, minutes).toISOString(),
        minutes: by,
      }),
    );
    const [hours, minutes] = expected.split(':').map(Number);
    expect(projectMedicationDay(plan, events, '2026-07-28').doses[1]).toMatchObject({
      status: 'postponed',
      displayMinutes: hours * 60 + minutes,
    });
  });
});

/** One case of the contract: `answered` and `postponed` name a dose as «id day». */
interface NearestCase {
  case: string;
  now: string;
  answered?: string[];
  postponed?: Record<string, string>;
  dose: string | null;
}

// DoseBoardTest.kt goes through the same cases, so the card and the widget cannot offer different doses.
describe('the dose the card is about', () => {
  it.each((contract.nearest as unknown as NearestCase[]).map((entry) => [entry.case, entry] as const))(
    '%s',
    (_name, { now, answered = [], postponed = {}, dose }) => {
      const events = [
        ...answered.map((key): MedicationEvent => {
          const [doseId, dayKey] = key.split(' ');
          return { id: `taken ${key}`, type: 'taken', doseId, dayKey, recordedAt: `${dayKey}T09:00:00` };
        }),
        ...Object.entries(postponed).map(([key, until]): MedicationEvent => {
          const [doseId, dayKey] = key.split(' ');
          const recordedAt = new Date(new Date(until).getTime() - 10 * 60_000).toISOString();
          return { id: `later ${key}`, type: 'postponed', doseId, dayKey, recordedAt, minutes: 10 };
        }),
      ];
      const nearest = nearestDose(
        (dayKey) => projectPlanFromCourses(contract.courses as unknown as MedicationCourse[], dayKey),
        events,
        new Date(now),
      );
      expect(nearest ? `${nearest.id} ${nearest.dayKey}` : null).toBe(dose);
    },
  );
});
