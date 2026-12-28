import cases from '../../modules/pora-device-settings/contract/doseAnswers.json';
import { FakeDoseAnswers, type ReminderData } from './fakeDoseAnswers';

const moment = ([year, month, day, hours, minutes]: number[]) =>
  new Date(year, month - 1, day, hours, minutes);
const answers = (list: { state: string; until?: number[] }[] = []) =>
  list.map((answer) => ({ ...answer, ...(answer.until ? { until: moment(answer.until).getTime() } : {}) }));

// The Kotlin side runs the same file in DoseAnswersTest.kt.
it.each(cases.map((entry) => [entry.name, entry] as const))('%s', (_name, entry) => {
  const phone = new FakeDoseAnswers();
  phone.settle([], JSON.stringify(answers(entry.known)));
  for (const answer of answers(entry.pending)) phone.remember(JSON.stringify(answer));
  const data: ReminderData = {
    source: 'pora-medication-reminder',
    courseId: 'c',
    doseId: 'd',
    ...entry.reminder.data,
  };
  expect(
    phone.silences(entry.reminder.identifier, data, moment(entry.now), (identifier) =>
      (entry.scheduled ?? []).includes(identifier),
    ),
  ).toBe(entry.silent);
});
