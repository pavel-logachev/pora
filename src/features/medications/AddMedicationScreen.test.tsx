import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { AddMedicationScreen } from './AddMedicationScreen';

const now = () => new Date(2026, 6, 28, 9, 0);
type View = Awaited<ReturnType<typeof render>>;

const openMore = (view: View) => fireEvent.press(view.getByRole('button', { name: /^Дополнительно/ }));

async function fillMain(view: View) {
  await fireEvent.changeText(view.getByPlaceholderText('Например, Микардис'), 'Телмисартан');
  await fireEvent.changeText(view.getByPlaceholderText('Например, 1 таблетка'), '1 таблетка');
}

async function pressAdd(view: View) {
  await fireEvent.press(view.getByRole('button', { name: 'Добавить в аптечку' }));
  const confirm = view.queryByRole('button', { name: 'Да, в 09:00' });
  if (confirm) await fireEvent.press(confirm);
}

jest.mock('@react-native-community/datetimepicker', () => {
  const ReactModule = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: (props: Record<string, unknown>) =>
      ReactModule.createElement(View, {
        ...props,
        testID: 'native-date-time-picker',
      }),
  };
});

describe('AddMedicationScreen', () => {
  beforeAll(() => {
    Object.defineProperty(Platform, 'OS', {
      configurable: true,
      value: 'android',
    });
  });

  it('keeps the Android picker open across re-renders so the wheels do not reset', async () => {
    const props = { onCancel: jest.fn(), onSave: jest.fn().mockResolvedValue(undefined) };
    const view = await render(
      <AddMedicationScreen now={() => new Date(2026, 6, 28, 9, 0)} {...props} />,
    );
    await fireEvent.press(view.getByRole('button', { name: 'Выбрать время: 09:00' }));
    const before = view.getByTestId('native-date-time-picker').props;
    // The app clock re-renders the screen every 30 s while the dialog is open.
    await view.rerender(
      <AddMedicationScreen now={() => new Date(2026, 6, 28, 9, 1)} {...props} />,
    );
    const after = view.getByTestId('native-date-time-picker').props;
    expect(after.onValueChange).toBe(before.onValueChange);
    expect(after.onDismiss).toBe(before.onDismiss);
    expect(after.value.getTime()).toBe(before.value.getTime());
  });

  it('submits times and dates selected through wheel pickers', async () => {
    const onSave = jest.fn().mockResolvedValue(undefined);
    const view = await render(
      <AddMedicationScreen
        now={() => new Date(2026, 6, 28, 9, 0)}
        onCancel={jest.fn()}
        onSave={onSave}
      />,
    );

    await fireEvent.changeText(
      view.getByPlaceholderText('Например, Микардис'),
      'Телмисартан',
    );
    await fireEvent.changeText(
      view.getByPlaceholderText('Например, 40 мг'),
      '40 мг',
    );
    await fireEvent.changeText(
      view.getByPlaceholderText('Например, 1 таблетка'),
      '1 таблетка',
    );
    expect(view.queryByPlaceholderText('09:00')).toBeNull();
    expect(view.queryByPlaceholderText('2026-07-28')).toBeNull();

    await fireEvent.press(
      view.getByRole('button', { name: 'Выбрать время: 09:00' }),
    );
    let picker = view.getByTestId('native-date-time-picker');
    expect(picker.props.mode).toBe('time');
    expect(picker.props.display).toBe('spinner');
    expect(picker.props.is24Hour).toBe(true);
    await fireEvent(
      picker,
      'valueChange',
      { nativeEvent: { timestamp: 0, utcOffset: 0 } },
      new Date(2026, 6, 28, 8, 30),
    );

    await fireEvent.press(
      view.getByRole('button', { name: 'Добавить время приема' }),
    );
    picker = view.getByTestId('native-date-time-picker');
    await fireEvent(
      picker,
      'valueChange',
      { nativeEvent: { timestamp: 0, utcOffset: 0 } },
      new Date(2026, 6, 28, 21, 15),
    );

    await openMore(view);
    await fireEvent.press(
      view.getByRole('button', {
        name: 'Выбрать дату начала: 2026-07-28',
      }),
    );
    picker = view.getByTestId('native-date-time-picker');
    expect(picker.props.mode).toBe('date');
    expect(picker.props.display).toBe('spinner');
    await fireEvent(
      picker,
      'valueChange',
      { nativeEvent: { timestamp: 0, utcOffset: 0 } },
      new Date(2026, 7, 2, 12, 0),
    );

    await fireEvent.press(
      view.getByRole('button', { name: 'Добавить дату окончания' }),
    );
    picker = view.getByTestId('native-date-time-picker');
    await fireEvent(
      picker,
      'valueChange',
      { nativeEvent: { timestamp: 0, utcOffset: 0 } },
      new Date(2026, 7, 31, 12, 0),
    );
    await fireEvent.changeText(
      view.getByPlaceholderText('Например, 28'),
      '28',
    );

    await fireEvent.press(
      view.getByRole('button', { name: 'Добавить в аптечку' }),
    );

    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({
          medicationName: 'Телмисартан',
          strength: '40 мг',
          dose: '1 таблетка',
          startDay: '2026-08-02',
          endDay: '2026-08-31',
          scheduledMinutes: [510, 1275],
          stockQuantity: 28,
        }),
      ),
    );
  });

  it('does not keep a suggested time when adding is cancelled', async () => {
    const view = await render(
      <AddMedicationScreen
        now={() => new Date(2026, 6, 28, 9, 0)}
        onCancel={jest.fn()}
        onSave={jest.fn()}
      />,
    );

    await fireEvent.press(
      view.getByRole('button', { name: 'Добавить время приема' }),
    );
    const picker = view.getByTestId('native-date-time-picker');
    await fireEvent(picker, 'dismiss');

    expect(
      view.queryByRole('button', { name: 'Выбрать время: 21:00' }),
    ).toBeNull();
    expect(view.queryByRole('button', { name: 'Удалить время: 09:00' })).toBeNull();
  });

  it('starts with the essentials and saves a medicine without opening the rest', async () => {
    const onSave = jest.fn().mockResolvedValue(undefined);
    const view = await render(<AddMedicationScreen now={now} onCancel={jest.fn()} onSave={onSave} />);

    expect(view.getByPlaceholderText('Например, Микардис')).toBeTruthy();
    expect(view.getByPlaceholderText('Например, 40 мг')).toBeTruthy();
    expect(view.getByPlaceholderText('Например, 1 таблетка')).toBeTruthy();
    expect(view.getByRole('button', { name: 'Выбрать время: 09:00' })).toBeTruthy();
    const more = view.getByRole('button', { name: /^Дополнительно/, expanded: false });
    expect(more).toBeTruthy();
    expect(view.getByText('Связь с едой, дни приема, срок курса, остаток')).toBeTruthy();
    for (const hidden of ['Связь с едой', 'Как часто', 'Период курса', 'Остаток дома']) {
      expect(view.queryByText(hidden)).toBeNull();
    }

    await fillMain(view);
    await pressAdd(view);
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith({
        medicationName: 'Телмисартан',
        dose: '1 таблетка',
        startDay: '2026-07-28',
        endDay: null,
        scheduledMinutes: [540],
        stockQuantity: null,
        stockUnit: 'таблеток',
        lowStockThreshold: 5,
      }),
    );
  });

  it('keeps what is set under «Дополнительно» and names it when the block is closed again', async () => {
    const onSave = jest.fn().mockResolvedValue(undefined);
    const view = await render(<AddMedicationScreen now={now} onCancel={jest.fn()} onSave={onSave} />);
    await fillMain(view);
    await openMore(view);
    await fireEvent.press(view.getByRole('button', { name: 'Связь с едой: после еды' }));
    await fireEvent.press(view.getByRole('button', { name: 'Как часто: Через день' }));
    await fireEvent.changeText(view.getByPlaceholderText('Например, 28'), '28');
    await openMore(view);

    expect(view.queryByText('Как часто')).toBeNull();
    expect(view.getByText('после еды · через день · дома 28 таблеток')).toBeTruthy();
    await pressAdd(view);
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({
          foodRelation: 'после еды',
          schedule: { kind: 'interval', everyDays: 2 },
          stockQuantity: 28,
        }),
      ),
    );
  });

  it('opens the closed block when the mistake is inside it', async () => {
    const onSave = jest.fn();
    const view = await render(<AddMedicationScreen now={now} onCancel={jest.fn()} onSave={onSave} />);
    await fillMain(view);
    await openMore(view);
    await fireEvent.changeText(view.getByPlaceholderText('Например, 28'), 'много');
    await openMore(view);
    await pressAdd(view);

    expect(view.getByText('Проверьте поле «Сколько осталось»')).toBeTruthy();
    expect(view.getByDisplayValue('много')).toBeTruthy();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('asks for no time when the medicine is taken as needed', async () => {
    const onSave = jest.fn().mockResolvedValue(undefined);
    const view = await render(<AddMedicationScreen now={now} onCancel={jest.fn()} onSave={onSave} />);
    await fillMain(view);
    await openMore(view);
    await fireEvent.press(view.getByRole('button', { name: 'Как часто: По необходимости' }));
    expect(view.queryByRole('button', { name: 'Выбрать время: 09:00' })).toBeNull();
    expect(view.getByText('По необходимости, без напоминаний')).toBeTruthy();
    await pressAdd(view);
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({ schedule: { kind: 'asNeeded' }, scheduledMinutes: [] }),
      ),
    );
  });

  it.each([
    ['closed for a plain course', {}, false],
    ['open when something in it is filled in', { stockQuantity: 12 }, true],
  ])('editing finds the block %s', async (_name, extras, expanded) => {
    const view = await render(
      <AddMedicationScreen
        course={{
          id: 'c',
          medicationId: 'm',
          medicationName: 'Телмисартан',
          dose: '1 таблетка',
          startDay: '2026-07-01',
          endDay: null,
          isPaused: false,
          scheduledTimes: [{ id: 't', scheduledMinutes: 480 }],
          stockQuantity: null,
          stockUnit: null,
          lowStockThreshold: null,
          createdAt: '2026-07-01T06:00:00.000Z',
          updatedAt: '2026-07-01T06:00:00.000Z',
          ...extras,
        }}
        now={now}
        onCancel={jest.fn()}
        onSave={jest.fn()}
      />,
    );
    expect(view.getByRole('button', { name: /^Дополнительно/, expanded })).toBeTruthy();
  });
});
