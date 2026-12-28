import type { CourseSchedule } from '../domain/courseSchedule';
import { courseSchedule, type MedicationCourse } from '../domain/medicationCourse';
import { doseBody } from './notificationPlan';

/** A course as the home screen widget needs it. Read by DoseBoard.kt. */
export interface WidgetCourse {
  title: string;
  /** Apart from the name: in a small widget the name may be cut short, the strength never. */
  strength: string;
  detail: string;
  startDay: string;
  endDay: string | null;
  schedule: CourseSchedule;
  times: { doseId: string; minutes: number }[];
}

/** «100 мг» does not fall apart at the end of a line. */
const unbroken = (text: string) => text.replace(/(\d) /g, '$1\u00a0');

/**
 * The schedule for the widget: the rules, not a list of coming doses. The widget works out the days by itself
 * and does not run dry when the app stays closed for a month.
 */
export function widgetSchedule(courses: MedicationCourse[]): WidgetCourse[] {
  return courses.flatMap((course) => {
    const schedule = courseSchedule(course);
    if (course.isPaused || schedule.kind === 'asNeeded') return [];
    return [
      {
        title: course.medicationName,
        strength: unbroken(course.strength ?? ''),
        detail: unbroken(doseBody(course)),
        startDay: course.startDay,
        endDay: course.endDay,
        schedule,
        times: course.scheduledTimes.map(({ id, scheduledMinutes }) => ({
          doseId: id,
          minutes: scheduledMinutes,
        })),
      },
    ];
  });
}
