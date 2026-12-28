import { act, fireEvent } from '@testing-library/react-native';

import { toLocalDayKey } from '../domain/localDay';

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
} from '../testing/appOnPhone';

const today = '2026-12-28';
async function openAppAndSettle() {
  const view = await openApp();
  await settle();
  return view;
}
const dose = () => mockPhone.widgetSchedule[0].times[0].doseId;
const widgetState = () => mockPhone.answers.latest(dose(), today)?.state;
const stock = async () => (await repository().listCourses())[0].stockQuantity;

/** The app has been open once with ten tablets at home, then it is closed. */
async function morningWithStock() {
  const [course] = await repository().listCourses();
  await repository().saveCourse({ ...course, stockQuantity: 10, stockUnit: 'таблеток' });
  await morningReminder();
}

/** The person comes back to the app that has been in the background. */
async function resumeApp() {
  await act(async () => appStateListener?.('active'));
  await settle();
}

describe('«Принял» on the home screen widget', () => {
  it('knows the schedule once the app has been opened, and follows its changes', async () => {
    await morningReminder();
    expect(mockPhone.widgetSchedule).toEqual([
      {
        title: 'Золофт',
        strength: '100\u00a0мг',
        detail: '1\u00a0таблетка',
        startDay: '2026-12-20',
        endDay: null,
        schedule: { kind: 'daily' },
        times: [{ doseId: expect.any(String), minutes: 540 }],
      },
    ]);
    const [course] = await repository().listCourses();
    await repository().setCoursePaused(course.id, true);
    await openApp().catch(() => undefined);
    await settle();
    expect(mockPhone.widgetSchedule).toEqual([]);
  });

  it('silences the repeats without the app and reaches the history and the stock when it opens', async () => {
    await morningWithStock();
    await killApp();
    expect(mockPhone.shade).toHaveLength(1);
    const id = mockPhone.pressWidget(dose(), today);
    const pressedAt = new Date();
    expect(mockPhone.shade).toEqual([]);
    expect(mockPhone.advanceTo(at(28, 20))).toEqual([]);
    expect(mockPhone.silenced).toHaveLength(3);
    expect(await stock()).toBe(10);

    const view = await reopenApp();
    expect(view.getByText('Принято')).toBeTruthy();
    expect(await repository().loadMedicationEvents()).toEqual([
      expect.objectContaining({
        id,
        type: 'taken',
        dayKey: today,
        recordedAt: pressedAt.toISOString(),
        medicationName: 'Золофт',
        stockDelta: -1,
      }),
    ]);
    expect(await stock()).toBe(9);
    expect(mockPhone.native.pendingAnswers()).toBe('[]');
    expect(widgetState()).toBe('answered');
    expect(mockPhone.advanceTo(at(29, 9, 1))).toEqual(['09:00 Пора: Золофт 100 мг']);
  });

  it('appears on the screen of an app that was only in the background, once', async () => {
    await morningWithStock();
    const view = await openApp();
    await settle();
    mockPhone.pressWidget(dose(), today);
    await resumeApp();
    expect(view.getByText('Принято')).toBeTruthy();
    expect(view.getByText('На сегодня все')).toBeTruthy();
    await resumeApp();
    expect(await eventTypes()).toEqual(['taken']);
    expect(await stock()).toBe(9);
    expect(mockPhone.advanceTo(at(28, 23))).toEqual([]);
  });

  it.each([
    ['is not given back by a form that was opened before it', undefined, 9],
    ['gives way to a quantity set by hand', '30', 30],
  ])('the tablet it takes off %s', async (_name, typed, left) => {
    await morningWithStock();
    const view = await openApp();
    await settle();
    await fireEvent.press(view.getByRole('tab', { name: 'Аптечка' }));
    await pressInApp(view, 'Золофт 100 мг');
    expect(view.getByDisplayValue('10')).toBeTruthy();
    mockPhone.pressWidget(dose(), today);
    await resumeApp();
    expect(await stock()).toBe(9);
    if (typed) await fireEvent.changeText(view.getByLabelText('Остаток'), typed);
    await pressInApp(view, 'Сохранить изменения');
    await settle();
    expect(await stock()).toBe(left);
  });

  it('taken back on the widget leaves the stock as it was and the reminders on', async () => {
    await morningWithStock();
    await killApp();
    const id = mockPhone.pressWidget(dose(), today);
    mockPhone.pressWidget(dose(), today, id);
    expect(mockPhone.advanceTo(at(28, 9, 16))).toEqual(['09:15 Не забудьте: Золофт 100 мг']);

    const view = await reopenApp();
    expect(view.queryByText('Принято')).toBeNull();
    expect((await eventTypes()).sort()).toEqual(['taken', 'undone']);
    expect(await stock()).toBe(10);
    expect(widgetState()).toBeUndefined();
    expect(mockPhone.advanceTo(at(28, 9, 31))).toEqual(['09:30 Не забудьте: Золофт 100 мг']);
  });

  it('is not counted twice when the reminder is answered as well', async () => {
    await morningWithStock();
    const view = await openApp();
    await settle();
    await pressInApp(view, /^Отметить прием/);
    await settle();
    mockPhone.pressWidget(dose(), today);
    await resumeApp();
    expect(await eventTypes()).toEqual(['taken']);
    expect(await stock()).toBe(9);
  });

  it('a mark dropped as a duplicate does not come back after an undo', async () => {
    await morningWithStock();
    const view = await openApp();
    await settle();
    mockPhone.pressWidget(dose(), today);
    await pressInApp(view, /^Отметить прием/);
    await pressInApp(view, 'Отменить последнее действие');
    await resumeApp();
    await resumeApp();
    expect(await stock()).toBe(9);
    expect(view.getByText('Принято')).toBeTruthy();
    await pressInApp(view, /Золофт 100 мг, Принято$/);
    await pressInApp(view, 'Снять отметку о приеме');
    await settle();
    await resumeApp();
    expect(view.queryByText('Принято')).toBeNull();
    expect(await stock()).toBe(10);
  });

  it('several days without the app all get into the history', async () => {
    await morningWithStock();
    await killApp();
    for (const day of [28, 29, 30]) {
      mockPhone.advanceTo(at(day, 9, 5));
      mockPhone.pressWidget(dose(), `2026-12-${day}`);
      expect(mockPhone.advanceTo(at(day, 23))).toEqual([]);
    }
    await reopenApp();
    expect((await repository().loadMedicationEvents()).map(({ dayKey }) => dayKey)).toEqual([
      '2026-12-28',
      '2026-12-29',
      '2026-12-30',
    ]);
    expect(await stock()).toBe(7);
  });

  it('is reminded with repeats however long the app stays closed', async () => {
    await morningReminder();
    await killApp();
    mockPhone.pressWidget(dose(), today);
    for (let day = 29; day < 29 + 100; day += 1) {
      const dayKey = toLocalDayKey(at(day, 12));
      expect(mockPhone.advanceTo(at(day, 9, 16))).toEqual([
        '09:00 Пора: Золофт 100 мг',
        '09:15 Не забудьте: Золофт 100 мг',
      ]);
      mockPhone.pressWidget(dose(), dayKey);
      expect(mockPhone.advanceTo(at(day, 23))).toEqual([]);
    }
    // The daily reminder brings its repeats and nothing else.
    expect([...mockPhone.alarms.keys()]).toEqual([expect.stringMatching(/:daily$/)]);
  });

  it('does not run out of dated reminders either', async () => {
    const [course] = await repository().listCourses();
    await repository().saveCourse({ ...course, schedule: { kind: 'interval', everyDays: 2 } });
    jest.setSystemTime(at(26, 21));
    await killApp(await openAppAndSettle());
    const reminded = mockPhone.advanceTo(at(28 + 200, 12));
    expect(reminded.filter((line) => line === '09:00 Пора: Золофт 100 мг')).toHaveLength(101);
    expect(reminded).toHaveLength(101 * 4);

    // The app finds the coming ones in place: nothing is set up twice, nothing is replaced.
    const coming = [...mockPhone.alarms.entries()];
    expect(coming.length).toBeGreaterThan(5);
    await reopenApp();
    for (const [identifier, request] of coming) expect(mockPhone.alarms.get(identifier)).toBe(request);
  });

  it('is told of a mark made in the app before the database has it, and of its undo', async () => {
    await morningReminder();
    const view = await openApp();
    await settle();
    stopDatabase();
    await pressInApp(view, /^Отметить прием/);
    expect(widgetState()).toBe('answered');
    await pressInApp(view, 'Отменить последнее действие');
    expect(widgetState()).toBe('open');
  });

  it('is told of «Отложить», also after the postponed moment', async () => {
    await morningReminder();
    const view = await openApp();
    await settle();
    await pressInApp(view, 'Отложить на 10 минут');
    await settle();
    mockPhone.advanceTo(at(28, 9, 20));
    await resumeApp();
    expect(mockPhone.answers.latest(dose(), today)).toEqual({
      doseId: dose(),
      dayKey: today,
      state: 'postponed',
      until: at(28, 9, 12).getTime(),
    });
  });

  it('shows the warning when the database refuses the mark', async () => {
    await morningReminder();
    const view = await openApp();
    await settle();
    jest.spyOn(mockDatabase, 'withTransactionAsync').mockRejectedValueOnce(new Error('disk is full'));
    mockPhone.pressWidget(dose(), today);
    await resumeApp();
    expect(view.getByText('Не удалось сохранить последнее действие')).toBeTruthy();
    expect(widgetState()).toBeUndefined();
    expect(mockPhone.advanceTo(at(28, 9, 16))).toEqual(['09:15 Не забудьте: Золофт 100 мг']);
  });
});

describe('the question about a rating', () => {
  async function week() {
    const [course] = await repository().listCourses();
    for (let day = 21; day <= 27; day += 1) {
      await repository().appendMedicationEvent({
        id: `day-${day}`,
        type: 'taken',
        doseId: course.scheduledTimes[0].id,
        dayKey: `2026-12-${day}`,
        recordedAt: at(day, 9).toISOString(),
      });
    }
  }

  it('comes once, at a calm moment, and never again', async () => {
    await week();
    jest.setSystemTime(at(28, 9, 5));
    const due = await openApp();
    expect(due.queryByText('Как вам «Пора»?')).toBeNull();
    await settle();
    // The mark makes the moment calm, but nothing jumps in under the finger.
    await pressInApp(due, /^Отметить прием/);
    await settle();
    expect(due.queryByText('Как вам «Пора»?')).toBeNull();
    await killApp(due);

    const calm = await reopenApp();
    expect(calm.getByText('Как вам «Пора»?')).toBeTruthy();
    await pressInApp(calm, 'Не сейчас');
    expect(calm.queryByText('Как вам «Пора»?')).toBeNull();
    expect(await repository().getSetting('ratingAsked')).not.toBeNull();
    await killApp(calm);

    const later = await reopenApp();
    expect(later.queryByText('Как вам «Пора»?')).toBeNull();
  });

  it('is not spent while the screen has no room for it', async () => {
    await week();
    jest.setSystemTime(at(28, 7));
    const permissions = jest.spyOn(mockPhone.api, 'getPermissionsAsync');
    permissions.mockResolvedValue({ status: 'denied' });
    const off = await openApp();
    await settle();
    expect(off.getByText('Напоминания выключены')).toBeTruthy();
    expect(off.queryByText('Как вам «Пора»?')).toBeNull();
    expect(await repository().getSetting('ratingAsked')).toBeNull();
    await killApp(off);
    permissions.mockRestore();

    const on = await reopenApp();
    expect(on.getByText('Как вам «Пора»?')).toBeTruthy();
  });

  it('counts as asked even if the person has just looked at it', async () => {
    await week();
    jest.setSystemTime(at(28, 7));
    const view = await openApp();
    expect(view.getByText('Как вам «Пора»?')).toBeTruthy();
    await settle();
    await killApp(view);
    const later = await reopenApp();
    expect(later.queryByText('Как вам «Пора»?')).toBeNull();
  });
});
