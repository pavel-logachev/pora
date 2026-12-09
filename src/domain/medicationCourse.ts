import {
  dailySchedule,
  isScheduledOn,
  normalizeSchedule,
  type CourseSchedule,
} from './courseSchedule';
import type { MedicationPlanItem } from './medicationDay';

/** Where a medicine came from in the bundled ЕСКЛП directory. Absent when the name was typed by hand. */
export interface MedicationCatalogReference {
  catalogSource?: string;
  catalogVersion?: string;
  catalogItemUuid?: string;
  catalogItemCode?: string;
  inn?: string;
  registrationNumber?: string;
  manufacturer?: string;
}

export const catalogReferenceKeys = [
  'catalogSource',
  'catalogVersion',
  'catalogItemUuid',
  'catalogItemCode',
  'inn',
  'registrationNumber',
  'manufacturer',
] as const satisfies readonly (keyof MedicationCatalogReference)[];

export interface NewMedicationCourseInput extends MedicationCatalogReference {
  medicationName: string;
  strength?: string;
  form?: string;
  dose: string;
  foodRelation?: string;
  startDay: string;
  endDay: string | null;
  /** Missing in data saved before 2.0: such courses repeat every day. */
  schedule?: CourseSchedule;
  scheduledMinutes: number[];
  stockQuantity: number | null;
  stockUnit: string | null;
  lowStockThreshold: number | null;
}

export interface MedicationCourseTime {
  id: string;
  scheduledMinutes: number;
}

export interface MedicationCourse extends MedicationCatalogReference {
  id: string;
  medicationId: string;
  medicationName: string;
  strength?: string;
  form?: string;
  dose: string;
  foodRelation?: string;
  startDay: string;
  endDay: string | null;
  schedule?: CourseSchedule;
  isPaused: boolean;
  scheduledTimes: MedicationCourseTime[];
  stockQuantity: number | null;
  stockUnit: string | null;
  lowStockThreshold: number | null;
  createdAt: string;
  updatedAt: string;
}

function optionalText(value: string | null | undefined): string | undefined {
  const normalized = value?.trim();
  return normalized ? normalized : undefined;
}

function nullableText(value: string | null | undefined): string | null {
  return optionalText(value) ?? null;
}

function assertDayKey(value: string, fieldName: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error(`${fieldName} должен быть в формате YYYY-MM-DD`);
  }
}

export function parseTimeList(value: string): number[] {
  const tokens = value
    .split(/[;,\s]+/)
    .map((token) => token.trim())
    .filter(Boolean);

  if (tokens.length === 0) {
    throw new Error('Добавьте хотя бы одно время приема');
  }

  return tokens.map((token) => {
    const match = /^(\d{1,2}):(\d{2})$/.exec(token);
    if (!match) throw new Error('Проверьте время приема, например 09:00');
    const hours = Number(match[1]);
    const minutes = Number(match[2]);
    if (hours > 23 || minutes > 59) {
      throw new Error('Проверьте время приема, например 09:00');
    }
    return hours * 60 + minutes;
  });
}

export function normalizeCourseInput(
  input: NewMedicationCourseInput,
): NewMedicationCourseInput {
  const medicationName = input.medicationName.trim();
  const dose = input.dose.trim();
  const schedule = normalizeSchedule(input.schedule);
  const scheduledMinutes =
    schedule.kind === 'asNeeded'
      ? []
      : [...new Set(input.scheduledMinutes)].sort((left, right) => left - right);

  if (!medicationName) {
    throw new Error('Укажите название лекарства');
  }
  if (!dose) {
    throw new Error('Укажите количество за один прием');
  }
  if (scheduledMinutes.length === 0 && schedule.kind !== 'asNeeded') {
    throw new Error('Добавьте хотя бы одно время приема');
  }
  if (
    scheduledMinutes.some(
      (minutes) => !Number.isInteger(minutes) || minutes < 0 || minutes > 1439,
    )
  ) {
    throw new Error('Время приема должно находиться в пределах суток');
  }

  assertDayKey(input.startDay, 'Дата начала');
  if (input.endDay) {
    assertDayKey(input.endDay, 'Дата окончания');
    if (input.endDay < input.startDay) {
      throw new Error('Дата окончания не может быть раньше даты начала');
    }
  }

  if (input.stockQuantity !== null && input.stockQuantity < 0) {
    throw new Error('Остаток не может быть отрицательным');
  }
  if (input.lowStockThreshold !== null && input.lowStockThreshold < 0) {
    throw new Error('Порог остатка не может быть отрицательным');
  }

  const catalogReference: MedicationCatalogReference = {};
  for (const key of catalogReferenceKeys) {
    const value = optionalText(input[key]);
    if (value) catalogReference[key] = value;
  }

  return {
    medicationName,
    ...(optionalText(input.strength)
      ? { strength: optionalText(input.strength) }
      : {}),
    ...(optionalText(input.form) ? { form: optionalText(input.form) } : {}),
    ...catalogReference,
    dose,
    ...(optionalText(input.foodRelation)
      ? { foodRelation: optionalText(input.foodRelation) }
      : {}),
    startDay: input.startDay,
    endDay: input.endDay,
    ...(schedule.kind === 'daily' ? {} : { schedule }),
    scheduledMinutes,
    stockQuantity: input.stockQuantity,
    stockUnit: nullableText(input.stockUnit),
    lowStockThreshold: input.lowStockThreshold,
  };
}

export function courseSchedule(course: Pick<MedicationCourse, 'schedule'>): CourseSchedule {
  return course.schedule ? normalizeSchedule(course.schedule) : dailySchedule;
}

export function isCourseActiveOn(course: MedicationCourse, dayKey: string): boolean {
  return (
    !course.isPaused &&
    course.startDay <= dayKey &&
    (!course.endDay || course.endDay >= dayKey)
  );
}

export function projectPlanFromCourses(
  courses: MedicationCourse[],
  dayKey: string,
): MedicationPlanItem[] {
  return courses
    .filter(
      (course) =>
        isCourseActiveOn(course, dayKey) &&
        isScheduledOn(courseSchedule(course), course.startDay, dayKey),
    )
    .flatMap((course) =>
      course.scheduledTimes.map((time) => ({
        id: time.id,
        courseId: course.id,
        medicationName: course.medicationName,
        ...(course.strength ? { strength: course.strength } : {}),
        dose: course.dose,
        scheduledMinutes: time.scheduledMinutes,
        ...(course.foodRelation
          ? { foodRelation: course.foodRelation }
          : {}),
      })),
    )
    .sort((left, right) => left.scheduledMinutes - right.scheduledMinutes);
}
