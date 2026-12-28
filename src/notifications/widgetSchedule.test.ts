import contract from '../../modules/pora-device-settings/contract/doseWidget.json';
import { projectPlanFromCourses, type MedicationCourse } from '../domain/medicationCourse';
import { widgetSchedule } from './widgetSchedule';

// DoseBoardTest.kt works out the same days from the same schedule, so the widget and the app cannot disagree.
const courses = contract.courses as unknown as MedicationCourse[];

it('hands the widget the running courses with a schedule', () => {
  expect(widgetSchedule(courses)).toEqual(contract.schedule);
});

it.each(Object.entries(contract.days))('%s has the doses of the contract in the app too', (day, doses) => {
  expect(projectPlanFromCourses(courses, day).map(({ id }) => id)).toEqual(doses);
});
