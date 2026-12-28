import contract from '../../modules/pora-device-settings/contract/reminderChain.json';
import { localTime, shiftDay } from '../domain/localDay';
import type { MedicationCourse } from '../domain/medicationCourse';
import {
  buildNotificationPlan,
  notificationData,
  type MedicationNotificationJob,
} from '../notifications/notificationPlan';
import { widgetSchedule, type WidgetCourse } from '../notifications/widgetSchedule';
import { FakeAndroidNotifications } from './fakeAndroidNotifications';

// ReminderChainTest.kt holds the phone to the same file: what a reminder adds while the app is closed is what
// the app itself would have planned.
const day = '2026-12-28';
type Entry = (typeof contract.adds)[number];

/** The contract counts days from the reminder and leaves the dates open. */
function fill<T>(template: unknown, dayKey: string, date = localTime(dayKey)): T {
  return JSON.parse(
    JSON.stringify(template)
      .replaceAll('{day-8}', shiftDay(day, -8))
      .replaceAll('{day}', dayKey)
      .replaceAll('{seconds}', String(date.getTime() / 1000)),
  ) as T;
}
function alarm({ id, kind, day: offset, minutes }: Entry) {
  const dayKey = shiftDay(day, offset);
  const date = localTime(dayKey, minutes);
  const content = contract.content[kind as 'dose' | 'repeat'];
  return { identifier: fill<string>(id, dayKey), date, ...fill<typeof content>(content, dayKey, date) };
}
const course = fill<MedicationCourse>(contract.course, day);
const adds = contract.adds.map(alarm);
const byId = <T extends { identifier: string }>(alarms: T[]) =>
  [...alarms].sort((left, right) => left.identifier.localeCompare(right.identifier));

beforeEach(() => void jest.useFakeTimers({ now: localTime(day, 23 * 60) }));
afterEach(() => void jest.useRealTimers());

it('is what the app plans', () => {
  const planned = new Map(
    buildNotificationPlan([course], new Date(), { repeatMinutes: contract.repeatMinutes }).map(
      (job): [string, MedicationNotificationJob] => [job.id, job],
    ),
  );
  for (const { identifier, date, title, body, data } of [alarm(contract.fired), ...adds]) {
    const job = planned.get(identifier);
    expect(job).toMatchObject({ title, body, trigger: { kind: 'date', date } });
    expect(job && notificationData(job)).toEqual(data);
  }
  expect(widgetSchedule([course])).toEqual(fill(contract.schedule, day));
});

it('is what a reminder adds on the fake phone', () => {
  const phone = new FakeAndroidNotifications();
  phone.widgetSchedule = fill<WidgetCourse[]>(contract.schedule, day);
  const { identifier, date, ...content } = alarm(contract.fired);
  phone.alarms.set(identifier, { identifier, content, trigger: { type: 'date', date } });
  expect(phone.advanceTo(date)).toEqual(['23:50 Пора: Золофт 100 мг']);
  expect(
    byId([...phone.alarms.values()].map((request) => ({
      identifier: request.identifier,
      date: request.trigger.date,
      ...request.content,
    }))),
  ).toEqual(byId(adds));
});
