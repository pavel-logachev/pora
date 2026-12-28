import React from 'react';
import { AppState, Platform } from 'react-native';
import { act, cleanup, fireEvent, render } from '@testing-library/react-native';
import type { SQLiteDatabase } from 'expo-sqlite';

import App from '../../App';
import { migrateDatabase } from '../data/database';
import { createSqliteAppRepository } from '../data/sqliteAppRepository';
import { FakeAndroidNotifications } from './fakeAndroidNotifications';
import { openNodeSqlite } from './nodeSqlite';

// The whole app over a real database and a fake AlarmManager: open-ended «Золофт» every day at 09:00 with
// the default repeats. Importing this file sets it all up for the tests of the importing one.

export let mockPhone: FakeAndroidNotifications;
export let mockDatabase: SQLiteDatabase;
/** The same database as the app reaches it: through a process that can end. */
let mockAppDatabase: SQLiteDatabase;

jest.mock('expo-notifications', () => ({
  __esModule: true,
  ...Object.fromEntries(
    [
      'setNotificationHandler',
      'setNotificationChannelAsync',
      'setNotificationCategoryAsync',
      'getPermissionsAsync',
      'requestPermissionsAsync',
      'getAllScheduledNotificationsAsync',
      'scheduleNotificationAsync',
      'cancelScheduledNotificationAsync',
      'getPresentedNotificationsAsync',
      'dismissNotificationAsync',
      'addNotificationResponseReceivedListener',
      'getLastNotificationResponse',
      'clearLastNotificationResponse',
    ].map((name) => [
      name,
      (...args: unknown[]) =>
        (mockPhone.api as unknown as Record<string, (...rest: unknown[]) => unknown>)[name](...args),
    ]),
  ),
  AndroidImportance: { MAX: 7 },
  AndroidNotificationPriority: { MAX: 'max' },
  AndroidNotificationVisibility: { PUBLIC: 1 },
  SchedulableTriggerInputTypes: {
    DAILY: 'daily',
    WEEKLY: 'weekly',
    DATE: 'date',
    TIME_INTERVAL: 'timeInterval',
  },
}));
jest.mock('expo-sqlite', () => ({
  SQLiteProvider: ({ children }: { children: React.ReactNode }) => children,
  useSQLiteContext: () => mockAppDatabase,
}));
// The native module is not there in tests, and an event without an id does not get into the database.
jest.mock('expo-crypto', () => ({ randomUUID: () => jest.requireActual('node:crypto').randomUUID() }));
jest.mock('../config', () => ({ poraApiBaseUrl: 'https://example.invalid', syncEnabled: false }));
jest.mock('../../modules/pora-device-settings/src/PoraDeviceSettingsModule', () => ({
  __esModule: true,
  get default() {
    return mockPhone.native;
  },
}));

export const at = (day: number, hours: number, minutes = 0) => new Date(2026, 11, day, hours, minutes);
export const wait = (ms: number) => act(async () => void (await new Promise((done) => setTimeout(done, ms))));
/** Until the app has stopped talking to the phone for a while. */
export async function settle() {
  for (let quiet = 0; quiet < 4; ) {
    await wait(20);
    quiet = mockPhone.pending === 0 ? quiet + 1 : 0;
  }
}

/** While it is set, nothing the app sends to the database gets there. */
let mockStuckDatabase: { promise: Promise<never>; abandon: () => void } | undefined;
/** The process ends between the press and the database: writes neither succeed nor fail. */
export function stopDatabase() {
  let abandon = () => undefined as void;
  const promise = new Promise<never>((_resolve, reject) => {
    abandon = () => reject(new Error('The process is gone'));
  });
  promise.catch(() => undefined);
  mockStuckDatabase = { promise, abandon };
}

/** The app is swiped away in the same moment. */
export async function killApp(view?: View) {
  mockPhone.killApp();
  await view?.unmount();
}

export async function reopenApp() {
  mockStuckDatabase?.abandon();
  mockStuckDatabase = undefined;
  await settle();
  mockPhone.restartApp();
  const view = await openApp();
  await settle();
  return view;
}

export const repository = () => createSqliteAppRepository(mockDatabase, { createId: () => `id-${++lastId}` });
let lastId = 0;
export let appStateListener: ((state: string) => void) | undefined;

export const eventTypes = async () => (await repository().loadMedicationEvents()).map(({ type }) => type);

export async function openApp() {
  const view = await render(<App />);
  // Not waitFor: the clock stands still in these tests, so it would never give up.
  for (let tries = 0; tries < 50 && !view.queryByText('Расписание'); tries += 1) await wait(20);
  expect(view.getByText('Расписание')).toBeTruthy();
  return view;
}

export type View = Awaited<ReturnType<typeof openApp>>;

/** Yesterday evening the app planned the morning, then the phone lay idle until the first reminder. */
export async function morningReminder() {
  jest.setSystemTime(at(27, 21));
  await openApp();
  await settle();
  await cleanup();
  expect(mockPhone.advanceTo(at(28, 9, 2))).toEqual(['09:00 Пора: Золофт 100 мг']);
}

export const pressInApp = (view: View, name: RegExp | string) =>
  fireEvent.press(view.getByRole('button', { name }));

beforeEach(async () => {
  jest.useFakeTimers({
    doNotFake: [
      'hrtime',
      'nextTick',
      'performance',
      'queueMicrotask',
      'requestAnimationFrame',
      'cancelAnimationFrame',
      'requestIdleCallback',
      'cancelIdleCallback',
      'setImmediate',
      'clearImmediate',
      'setInterval',
      'clearInterval',
      'setTimeout',
      'clearTimeout',
    ],
  });
  jest.replaceProperty(Platform, 'OS', 'android');
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    appStateListener = listener as (state: string) => void;
    return { remove: () => undefined } as ReturnType<typeof AppState.addEventListener>;
  });
  jest.setSystemTime(at(20, 12));
  mockPhone = new FakeAndroidNotifications();
  mockDatabase = openNodeSqlite();
  mockStuckDatabase = undefined;
  mockAppDatabase = new Proxy(mockDatabase, {
    get: (database, name: keyof SQLiteDatabase) =>
      async (...args: unknown[]) =>
        mockStuckDatabase?.promise ??
        (database[name] as unknown as (...rest: unknown[]) => unknown)(...args),
  });
  await migrateDatabase(mockDatabase);
  await repository().createCourse({
    medicationName: 'Золофт',
    strength: '100 мг',
    dose: '1 таблетка',
    startDay: '2026-12-20',
    endDay: null,
    scheduledMinutes: [540],
    stockQuantity: null,
    stockUnit: null,
    lowStockThreshold: null,
  });
});

afterEach(async () => {
  mockStuckDatabase?.abandon();
  await cleanup();
  await settle();
  jest.restoreAllMocks();
  jest.useRealTimers();
});
