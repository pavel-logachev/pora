import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { projectPlanFromCourses, type MedicationCourse } from '../../domain/medicationCourse';
import type { MedicationEvent, MedicationPlanItem } from '../../domain/medicationDay';
import { TodayScreen } from './TodayScreen';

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

const initialEvents: MedicationEvent[] = [
  {
    id: 'taken-vitamin',
    type: 'taken',
    doseId: 'vitamin-d3-0730',
    recordedAt: '2026-07-28T07:34:00.000Z',
  },
];

describe('TodayScreen', () => {
  it('advances after confirmation and lets the user undo the action', async () => {
    const eventIds = ['taken-telmisartan', 'undo-telmisartan'];
    const onEvent = jest.fn();

    const view = await render(
      <TodayScreen
        plan={plan}
        initialEvents={initialEvents}
        createEventId={() => eventIds.shift() ?? 'unexpected-event'}
        now={() => new Date('2026-07-28T09:02:00.000Z')}
        onEvent={onEvent}
      />,
    );

    expect(view.getByText('Телмисартан 40 мг')).toBeTruthy();

    await fireEvent.press(view.getByRole('button', { name: /^Отметить прием \d\d:\d\d$/ }));

    expect(view.getAllByText('Магний цитрат')).toHaveLength(2);
    expect(view.getByText('Прием отмечен')).toBeTruthy();

    await fireEvent.press(
      view.getByRole('button', { name: 'Отменить последнее действие' }),
    );

    expect(view.getByText('Телмисартан 40 мг')).toBeTruthy();
    expect(onEvent).toHaveBeenCalledTimes(2);
  });

  it('warns that reminders are off and offers to enable them', async () => {
    const onEnableReminders = jest.fn();
    const view = await render(
      <TodayScreen
        plan={plan}
        now={() => new Date('2026-07-28T09:02:00.000Z')}
        remindersOff
        onEnableReminders={onEnableReminders}
      />,
    );
    await fireEvent.press(view.getByRole('button', { name: /Напоминания выключены/ }));
    expect(onEnableReminders).toHaveBeenCalledTimes(1);
  });

  it('does not warn about reminders when notifications are allowed', async () => {
    const view = await render(
      <TodayScreen plan={plan} now={() => new Date('2026-07-28T09:02:00.000Z')} />,
    );
    expect(view.queryByRole('button', { name: /Напоминания выключены/ })).toBeNull();
  });

  it('lets the user skip the current dose without recording it as taken', async () => {
    const onEvent = jest.fn();
    const view = await render(
      <TodayScreen
        plan={plan}
        initialEvents={initialEvents}
        createEventId={() => 'skipped-telmisartan'}
        now={() => new Date('2026-07-28T09:05:00.000Z')}
        onEvent={onEvent}
      />,
    );

    await fireEvent.press(
      view.getByRole('button', { name: 'Пропустить этот прием' }),
    );

    expect(view.getAllByText('Магний цитрат')).toHaveLength(2);
    expect(view.getByText('Прием пропущен')).toBeTruthy();
    expect(onEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'skipped-telmisartan',
        type: 'skipped',
        doseId: 'telmisartan-0900',
      }),
    );
  });

  it('shows an honest empty state that starts medication creation', async () => {
    const onAddMedication = jest.fn();
    const view = await render(
      <TodayScreen
        plan={[]}
        now={() => new Date('2026-07-28T09:05:00.000Z')}
        onAddMedication={onAddMedication}
      />,
    );

    await fireEvent.press(
      view.getByRole('button', { name: 'Добавить первое лекарство' }),
    );

    expect(onAddMedication).toHaveBeenCalledTimes(1);
    expect(view.queryByText('ЛОКАЛЬНО И БЕЗ АККАУНТА')).toBeNull();
    expect(view.queryByText('0 из 0 принято')).toBeNull();
  });

  it('reflects an intake recorded from a system notification', async () => {
    const now = () => new Date('2026-07-28T09:05:00.000Z');
    const view = await render(
      <TodayScreen plan={plan} initialEvents={initialEvents} now={now} />,
    );

    await view.rerender(
      <TodayScreen
        plan={plan}
        initialEvents={[
          ...initialEvents,
          {
            id: 'notification-taken',
            type: 'taken',
            doseId: 'telmisartan-0900',
            dayKey: '2026-07-28',
            recordedAt: '2026-07-28T09:04:00.000Z',
          },
        ]}
        now={now}
      />,
    );

    expect(view.getByText('2 из 3 принято')).toBeTruthy();
    expect(view.getAllByText('Магний цитрат')).toHaveLength(2);
  });

  it('labels a missed intake as overdue instead of current', async () => {
    const view = await render(
      <TodayScreen
        plan={plan}
        initialEvents={[]}
        now={() => new Date('2026-07-28T10:45:00')}
      />,
    );

    expect(view.getAllByText('Просрочено').length).toBeGreaterThan(0);
    // The last of the two missed ones, as on the widget. The other one is in the list.
    expect(view.getByRole('button', { name: 'Отметить прием 09:00' })).toBeTruthy();
    expect(view.getByRole('button', { name: '07:30, Витамин D3, Просрочено' })).toBeTruthy();
    expect(view.queryByText('Пора принять, до 08:00')).toBeNull();
  });

  it('offers what is due now, not what was postponed to later', async () => {
    const onEvent = jest.fn();
    const doses = [plan[1], { ...plan[2], scheduledMinutes: 9 * 60 }];
    const later: MedicationEvent = {
      id: 'later',
      type: 'postponed',
      doseId: 'telmisartan-0900',
      dayKey: '2026-07-28',
      recordedAt: new Date('2026-07-28T09:00:00').toISOString(),
      minutes: 60,
    };
    const view = await render(
      <TodayScreen
        plan={doses}
        initialEvents={[later]}
        now={() => new Date('2026-07-28T09:20:00')}
        onEvent={onEvent}
      />,
    );
    await fireEvent.press(view.getByRole('button', { name: 'Отметить прием 09:00' }));
    expect(onEvent).toHaveBeenCalledWith(expect.objectContaining({ doseId: 'magnesium-2100' }));
    // The postponed one is next, and it is not offered in one touch before its time.
    expect(view.getByText('Отложено · 10:00')).toBeTruthy();
    expect(view.queryByRole('button', { name: /^Отметить прием/ })).toBeNull();
  });

  it('keeps a late dose of yesterday on the card after midnight and marks it for its own day', async () => {
    const onEvent = jest.fn();
    const course: MedicationCourse = {
      id: 'c',
      medicationId: 'm',
      medicationName: 'Мелатонин',
      strength: '3 мг',
      dose: '1 таблетка',
      startDay: '2026-07-01',
      endDay: null,
      isPaused: false,
      scheduledTimes: [{ id: 'night', scheduledMinutes: 23 * 60 + 50 }],
      stockQuantity: null,
      stockUnit: null,
      lowStockThreshold: null,
      createdAt: '2026-07-01T06:00:00.000Z',
      updatedAt: '2026-07-01T06:00:00.000Z',
    };
    const view = await render(
      <TodayScreen
        courses={[course]}
        plan={projectPlanFromCourses([course], '2026-07-29')}
        now={() => new Date('2026-07-29T00:10:00')}
        onEvent={onEvent}
      />,
    );
    expect(view.getByText('Сейчас · до 00:20')).toBeTruthy();
    // The list is today's: tonight's dose is still ahead.
    expect(view.getByRole('button', { name: '23:50, Мелатонин 3 мг, Ожидается' })).toBeTruthy();
    await fireEvent.press(view.getByRole('button', { name: 'Отметить прием 23:50' }));
    expect(onEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'taken', doseId: 'night', dayKey: '2026-07-28' }),
    );
    expect(view.getByText('Следующий прием')).toBeTruthy();
    await fireEvent.press(view.getByRole('button', { name: 'Отменить последнее действие' }));
    expect(view.getByText('Сейчас · до 00:20')).toBeTruthy();
  });

  it('labels a future intake as next before its current window', async () => {
    const view = await render(
      <TodayScreen
        plan={plan}
        initialEvents={initialEvents}
        now={() => new Date('2026-07-28T08:00:00')}
      />,
    );

    expect(view.getByText('Следующий прием')).toBeTruthy();
    expect(view.queryByText('Сейчас')).toBeNull();
    expect(view.getAllByText('Ожидается')).toHaveLength(2);
  });

  it('asks before marking a future intake as taken', async () => {
    const view = await render(
      <TodayScreen
        plan={plan}
        initialEvents={initialEvents}
        now={() => new Date('2026-07-28T08:00:00')}
      />,
    );

    await fireEvent.press(
      view.getByRole('button', { name: /^Уже приняли\? Отметить прием: Телмисартан 40 мг, 09:00$/ }),
    );
    expect(view.getByText('Телмисартан 40 мг, по плану в 09:00')).toBeTruthy();
    expect(view.getAllByText('Ожидается')).toHaveLength(2);

    await fireEvent.press(view.getByRole('button', { name: 'Да, отметить прием' }));
    expect(view.getAllByText('Ожидается')).toHaveLength(1);
  });

  it('undoes the mark of the day it was made on, even right after midnight', async () => {
    let time = new Date('2026-07-28T23:59:58');
    const onEvent = jest.fn();
    const screen = () => (
      <TodayScreen plan={plan.slice(2)} courses={[]} now={() => time} onEvent={onEvent} />
    );
    const view = await render(screen());
    await fireEvent.press(view.getByRole('button', { name: /^Отметить прием/ }));
    time = new Date('2026-07-29T00:00:01');
    await view.rerender(screen());
    await fireEvent.press(view.getByRole('button', { name: 'Отменить последнее действие' }));

    const [[taken], [undone, target]] = onEvent.mock.calls;
    expect(undone).toMatchObject({ type: 'undone', targetEventId: taken.id, dayKey: '2026-07-28' });
    expect(target).toEqual(taken);
  });

  it('takes the mark back when it could not be saved', async () => {
    const view = await render(
      <TodayScreen
        plan={plan.slice(2)}
        now={() => new Date('2026-07-28T21:02:00')}
        onEvent={() => Promise.reject(new Error('disk is full'))}
      />,
    );
    await fireEvent.press(view.getByRole('button', { name: /^Отметить прием/ }));
    expect(view.queryByText('Принято')).toBeNull();
    expect(view.queryByText('Прием отмечен')).toBeNull();
    expect(view.getByRole('button', { name: /^Отметить прием/ })).toBeTruthy();
  });

  it('sums up a day with a single dose in plain words', async () => {
    const view = await render(
      <TodayScreen plan={plan.slice(2)} now={() => new Date('2026-07-28T21:02:00')} />,
    );
    await fireEvent.press(view.getByRole('button', { name: /^Отметить прием/ }));
    expect(view.getByText('Прием отмечен.')).toBeTruthy();
  });
});
