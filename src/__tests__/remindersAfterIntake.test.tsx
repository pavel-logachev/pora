import React from 'react';
import { act, render } from '@testing-library/react-native';

import {
  appStateListener,
  at,
  eventTypes,
  killApp,
  mockDatabase,
  mockPhone,
  morningReminder,
  openApp,
  pressInApp,
  reopenApp,
  repository,
  settle,
  stopDatabase,
  wait,
} from '../testing/appOnPhone';
import App from '../../App';

// Open-ended «Золофт» every day at 09:00 with the default repeats, which is how the bug was met.

describe('reminders after an intake is answered', () => {
  it('repeats while the dose is unanswered', async () => {
    await morningReminder();
    expect(mockPhone.advanceTo(at(28, 12))).toEqual([
      '09:15 Не забудьте: Золофт 100 мг',
      '09:30 Не забудьте: Золофт 100 мг',
      '09:45 Не забудьте: Золофт 100 мг',
    ]);
  });

  it.each([
    ['PORA_TAKEN', 'taken'],
    ['PORA_SKIPPED', 'skipped'],
  ])('%s in the reminder silences the dose even if the app is closed at once', async (button, type) => {
    await morningReminder();
    mockPhone.press(button);
    // The process starts, reads the press and is swiped away two round trips later.
    const view = await render(<App />);
    await wait(2.5 * mockPhone.latency);
    mockPhone.killApp();
    await view.unmount();

    expect(await eventTypes()).toEqual([type]);
    expect(mockPhone.advanceTo(at(28, 23))).toEqual([]);
    // Tomorrow is a new dose.
    expect(mockPhone.advanceTo(at(29, 9, 1))).toEqual(['09:00 Пора: Золофт 100 мг']);
  });

  it.each([
    [/^Отметить прием \d\d:\d\d$/, 'taken'],
    ['Пропустить этот прием', 'skipped'],
  ])('marking in the app (%s) silences the dose even if the app is closed at once', async (name, type) => {
    await morningReminder();
    const view = await openApp();
    await settle();
    await pressInApp(view, name);
    await wait(1.5 * mockPhone.latency);
    mockPhone.killApp();
    await view.unmount();

    expect(await eventTypes()).toEqual([type]);
    expect(mockPhone.advanceTo(at(28, 23))).toEqual([]);
  });

  it('does not bring repeats back from a schedule that was being rebuilt during the tap', async () => {
    await morningReminder();
    const view = await openApp();
    await settle();
    // Repeats have to be scheduled again (say, the phone was restarted), so the rebuild has work to do.
    for (const id of [...mockPhone.alarms.keys()]) {
      if (id.includes(':repeat-')) mockPhone.alarms.delete(id);
    }
    mockPhone.slow = { schedule: 60 };
    await act(async () => appStateListener?.('active'));
    await wait(100);
    await pressInApp(view, /^Отметить прием/);
    await settle();

    expect(mockPhone.advanceTo(at(28, 23))).toEqual([]);
    expect(mockPhone.advanceTo(at(29, 9, 20))).toEqual([
      '09:00 Пора: Золофт 100 мг',
      '09:15 Не забудьте: Золофт 100 мг',
    ]);
  });

  it('does not bring repeats back from a refresh that started before the tap and finished after it', async () => {
    await morningReminder();
    const view = await openApp();
    await settle();
    // Returning to the app starts a refresh, and this once the phone takes its time to answer it.
    mockPhone.slow = { permissions: 400 };
    await act(async () => appStateListener?.('active'));
    await wait(4 * mockPhone.latency);
    mockPhone.slow = {};
    await pressInApp(view, /^Отметить прием/);
    await settle();

    expect(await eventTypes()).toEqual(['taken']);
    expect(mockPhone.advanceTo(at(28, 23))).toEqual([]);
  });

  it('clears the shade of the answered dose', async () => {
    await morningReminder();
    mockPhone.advanceTo(at(28, 9, 20));
    expect(mockPhone.shade).toHaveLength(2);
    const view = await openApp();
    await pressInApp(view, /^Отметить прием/);
    await settle();
    expect(mockPhone.shade).toEqual([]);
  });

  it('cleans up on the next launch what an interrupted version left behind', async () => {
    await morningReminder();
    const [course] = await repository().listCourses();
    await repository().appendMedicationEvent({
      id: 'recorded-but-not-silenced',
      type: 'taken',
      doseId: course.scheduledTimes[0].id,
      dayKey: '2026-12-28',
      recordedAt: at(28, 9, 2).toISOString(),
    });
    await openApp();
    await settle();
    expect(mockPhone.shade).toEqual([]);
    expect(mockPhone.advanceTo(at(28, 23))).toEqual([]);
  });

  it('brings the remaining repeats back after an undo', async () => {
    await morningReminder();
    const view = await openApp();
    await pressInApp(view, /^Отметить прием/);
    await settle();
    await pressInApp(view, 'Отменить последнее действие');
    await settle();
    expect((await eventTypes()).sort()).toEqual(['taken', 'undone']);
    expect(mockPhone.advanceTo(at(28, 9, 31))).toEqual([
      '09:15 Не забудьте: Золофт 100 мг',
      '09:30 Не забудьте: Золофт 100 мг',
    ]);
  });

  it('goes back to reminding when the answer could not be saved', async () => {
    await morningReminder();
    const view = await openApp();
    await settle();
    const write = jest
      .spyOn(mockDatabase, 'withTransactionAsync')
      .mockRejectedValueOnce(new Error('disk is full'));
    await pressInApp(view, /^Отметить прием/);
    await settle();
    expect(write).toHaveBeenCalledTimes(1);
    expect(view.getByText('Не удалось сохранить последнее действие')).toBeTruthy();
    // The screen does not claim what is not stored.
    expect(view.queryByText('Принято')).toBeNull();
    expect(view.queryByText('Прием отмечен')).toBeNull();
    expect(mockPhone.advanceTo(at(28, 9, 16))).toEqual(['09:15 Не забудьте: Золофт 100 мг']);
    await pressInApp(view, /^Отметить прием/);
    await settle();
    expect(view.queryByText('Не удалось сохранить последнее действие')).toBeNull();
    expect(view.getByText('Принято')).toBeTruthy();
    expect(mockPhone.advanceTo(at(28, 23))).toEqual([]);
  });

  it('postpones as many times as asked and stops after «Принял»', async () => {
    await morningReminder();
    await openApp();
    await settle();
    for (const minute of [12, 22, 32]) {
      mockPhone.press('PORA_POSTPONED_10');
      await settle();
      expect(mockPhone.advanceTo(at(28, 9, minute))).toEqual([
        `09:${minute} Вы просили напомнить: Золофт 100 мг`,
      ]);
    }
    mockPhone.press('PORA_TAKEN');
    await settle();
    expect(mockPhone.advanceTo(at(28, 23))).toEqual([]);
  });

  it('keeps «+10 мин» from the app and drops the repeats it covers', async () => {
    await morningReminder();
    const view = await openApp();
    await pressInApp(view, 'Отложить на 10 минут');
    await settle();
    expect(mockPhone.advanceTo(at(28, 12))).toEqual([
      '09:12 Вы просили напомнить: Золофт 100 мг',
      '09:30 Не забудьте: Золофт 100 мг',
      '09:45 Не забудьте: Золофт 100 мг',
    ]);
  });

  it('takes the new interval into the reminders that are already set', async () => {
    await morningReminder();
    await repository().setSetting('repeatMinutes', '30');
    const view = await openApp();
    await settle();
    await killApp(view);
    // The third day is out of reach of what the app has planned itself.
    mockPhone.advanceTo(at(31, 0));
    expect(mockPhone.advanceTo(at(31, 12))).toEqual([
      '09:00 Пора: Золофт 100 мг',
      '09:30 Не забудьте: Золофт 100 мг',
      '10:00 Не забудьте: Золофт 100 мг',
      '10:30 Не забудьте: Золофт 100 мг',
    ]);
  });

  it('brings no repeats when they are switched off', async () => {
    await morningReminder();
    await repository().setSetting('repeatMinutes', '0');
    const view = await openApp();
    await settle();
    await killApp(view);
    mockPhone.advanceTo(at(31, 0));
    expect(mockPhone.advanceTo(at(31, 12))).toEqual(['09:00 Пора: Золофт 100 мг']);
  });

  it('stays silent at the planned time when the dose was marked ahead', async () => {
    jest.setSystemTime(at(28, 8, 20));
    const view = await openApp();
    await settle();
    await pressInApp(view, /^Уже приняли\? Отметить прием/);
    await pressInApp(view, 'Да, отметить прием');
    await settle();
    expect(await eventTypes()).toEqual(['taken']);
    expect(mockPhone.advanceTo(at(28, 23))).toEqual([]);
    // The app stays closed: every following day still has its reminder, ten Mondays on as well.
    const mornings = mockPhone
      .advanceTo(new Date(2027, 2, 8, 12))
      .filter((line) => line === '09:00 Пора: Золофт 100 мг');
    expect(mornings).toHaveLength(70);
  });

  it.each([
    [/^Отметить прием \d\d:\d\d$/, 'taken', 'Принято'],
    ['Пропустить этот прием', 'skipped', 'Пропущено'],
  ])('%s holds even if the process ends before the database is reached', async (name, type, label) => {
    await morningReminder();
    const view = await openApp();
    await settle();
    stopDatabase();
    await pressInApp(view, name);
    expect(view.getByText(label)).toBeTruthy();
    await killApp(view);

    expect(mockPhone.advanceTo(at(28, 12))).toEqual([]);
    // The alarms were still there, the check before showing kept them silent.
    expect(mockPhone.silenced).toHaveLength(3);
    expect(await eventTypes()).toEqual([]);

    const reopened = await reopenApp();
    expect(reopened.getByText(label)).toBeTruthy();
    expect(await eventTypes()).toEqual([type]);
    expect(mockPhone.native.pendingAnswers()).toBe('[]');
    expect(mockPhone.advanceTo(at(29, 9, 1))).toEqual(['09:00 Пора: Золофт 100 мг']);
  });

  it('a press on the reminder counts even if the app never got to start', async () => {
    await morningReminder();
    await killApp();
    mockPhone.press('PORA_TAKEN');
    const pressedAt = new Date();
    expect(mockPhone.advanceTo(at(28, 12))).toEqual([]);

    const view = await reopenApp();
    expect(view.getByText('Принято')).toBeTruthy();
    const [event] = await repository().loadMedicationEvents();
    expect(event).toMatchObject({ type: 'taken', recordedAt: pressedAt.toISOString() });
  });

  it('«Отложить» on the reminder works without the app and with repeats off', async () => {
    await repository().setSetting('repeatMinutes', '0');
    await morningReminder();
    await killApp();
    mockPhone.press('PORA_POSTPONED_10');
    expect(mockPhone.advanceTo(at(28, 12)).map((line) => line.slice(0, 5))).toEqual(['09:12']);
  });

  it('an undo right before the app is closed is not lost either', async () => {
    await morningReminder();
    const view = await openApp();
    await pressInApp(view, /^Отметить прием/);
    await settle();
    stopDatabase();
    await pressInApp(view, 'Отменить последнее действие');
    await killApp(view);
    const reopened = await reopenApp();
    expect(reopened.queryByText('Принято')).toBeNull();
    expect((await eventTypes()).sort()).toEqual(['taken', 'undone']);
    expect(mockPhone.advanceTo(at(28, 9, 16))).toEqual(['09:15 Не забудьте: Золофт 100 мг']);
  });

  it('keeps an old rebuild with a failed call from bringing cancelled repeats back', async () => {
    await morningReminder();
    const view = await openApp();
    await settle();
    for (const id of [...mockPhone.alarms.keys()]) {
      if (id.includes(':repeat-')) mockPhone.alarms.delete(id);
    }
    // One call fails at once, the others of the same rebuild are still on their way.
    mockPhone.slow = { schedule: 300 };
    mockPhone.failing = { getPresented: 1 };
    await act(async () => appStateListener?.('active'));
    await wait(5 * mockPhone.latency);
    mockPhone.slow = { schedule: 0 };
    mockPhone.failing = { schedule: 1 };
    await pressInApp(view, /^Отметить прием/);
    await wait(400);
    await settle();
    const today = [...mockPhone.alarms.keys()].filter((id) => id.includes(':2026-12-28:'));
    expect(today).toEqual([]);
  });

  it('stays silent when the alarms could not be cancelled at all', async () => {
    await morningReminder();
    const view = await openApp();
    await settle();
    mockPhone.failing = { cancel: 1000 };
    await pressInApp(view, /^Отметить прием/);
    await settle();
    expect(mockPhone.advanceTo(at(28, 23))).toEqual([]);
    expect(mockPhone.silenced).toHaveLength(3);
  });

  it('counts a morning dose snoozed over midnight for its own day', async () => {
    await repository().setSetting('repeatMinutes', '0');
    await morningReminder();
    await openApp();
    await settle();
    expect(mockPhone.advanceTo(at(28, 23, 55))).toEqual([]);
    mockPhone.press('PORA_POSTPONED_10');
    await settle();
    expect(mockPhone.advanceTo(at(29, 0, 5))).toEqual(['00:05 Вы просили напомнить: Золофт 100 мг']);
    mockPhone.press('PORA_TAKEN');
    await settle();
    expect((await repository().loadMedicationEvents()).map(({ dayKey }) => dayKey)).toEqual([
      '2026-12-28',
      '2026-12-28',
    ]);
    expect(mockPhone.advanceTo(at(29, 9, 1))).toEqual(['09:00 Пора: Золофт 100 мг']);
  });

  it('promises the time at which it then reminds, however often «+10 мин» is pressed', async () => {
    await morningReminder();
    const view = await openApp();
    await pressInApp(view, 'Отложить на 10 минут');
    await settle();
    jest.setSystemTime(at(28, 9, 3));
    await pressInApp(view, 'Отложить на 10 минут');
    await settle();
    expect(view.getByText('Отложено · 09:13')).toBeTruthy();
    expect(mockPhone.advanceTo(at(28, 9, 29))).toEqual(['09:13 Вы просили напомнить: Золофт 100 мг']);
  });

  it('moves a dose postponed ahead of time from its plan', async () => {
    jest.setSystemTime(at(28, 8, 40));
    const view = await openApp();
    await settle();
    await pressInApp(view, 'Отложить на 10 минут');
    await settle();
    expect(view.getByText('Напомним в 09:10')).toBeTruthy();
    expect(view.getByText('Отложено · 09:10')).toBeTruthy();
    expect(mockPhone.advanceTo(at(28, 9, 29))).toEqual(['09:10 Вы просили напомнить: Золофт 100 мг']);
  });

  it('«Отложить на 1 час» holds back the old repeats even if the app is closed at once', async () => {
    await morningReminder();
    const view = await openApp();
    await settle();
    await pressInApp(view, /Золофт 100 мг, Сейчас$/);
    stopDatabase();
    await pressInApp(view, 'Отложить на 1 час');
    await wait(1.5 * mockPhone.latency);
    await killApp(view);
    expect(mockPhone.advanceTo(at(28, 12))).toEqual(['10:02 Вы просили напомнить: Золофт 100 мг']);
    expect(mockPhone.silenced).toHaveLength(3);
  });

  it('keeps the old repeats when the process ended before the snooze was scheduled', async () => {
    await morningReminder();
    const view = await openApp();
    await settle();
    await pressInApp(view, /Золофт 100 мг, Сейчас$/);
    stopDatabase();
    mockPhone.slow = { schedule: 500 };
    await pressInApp(view, 'Отложить на 1 час');
    await killApp(view);
    mockPhone.slow = {};
    expect(mockPhone.advanceTo(at(28, 9, 16))).toEqual(['09:15 Не забудьте: Золофт 100 мг']);
  });
});
