import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import type { MedicationCourse } from '../../domain/medicationCourse';
import { CabinetScreen } from './CabinetScreen';

const course: MedicationCourse = {
  id: 'course-1',
  medicationId: 'med-1',
  medicationName: 'Телмисартан',
  strength: '40 мг',
  dose: '1 таблетка',
  foodRelation: 'после завтрака',
  startDay: '2026-07-28',
  endDay: null,
  isPaused: false,
  scheduledTimes: [{ id: 'time-1', scheduledMinutes: 540 }],
  stockQuantity: 4,
  stockUnit: 'таблеток',
  lowStockThreshold: 5,
  createdAt: '2026-07-28T06:00:00.000Z',
  updatedAt: '2026-07-28T06:00:00.000Z',
};

describe('CabinetScreen', () => {
  it('shows course status and exposes edit, pause and stock actions', async () => {
    const onEdit = jest.fn();
    const onTogglePause = jest.fn();
    const onChangeStock = jest.fn();
    const view = await render(
      <CabinetScreen
        courses={[course]}
        onAdd={jest.fn()}
        onChangeStock={onChangeStock}
        onDelete={jest.fn()}
        onEdit={onEdit}
        onTogglePause={onTogglePause}
      />,
    );

    expect(view.getByText('4 таблетки')).toBeTruthy();
    expect(view.getByText('Пора купить. Хватит на 4 дня')).toBeTruthy();
    expect(view.getByText('Каждый день в 09:00')).toBeTruthy();
    await fireEvent.press(
      view.getByRole('button', { name: 'Действия с курсом Телмисартан' }),
    );
    await fireEvent.press(view.getByRole('button', { name: 'Поставить на паузу' }));
    await fireEvent.press(view.getByRole('button', { name: 'Телмисартан 40 мг' }));
    await fireEvent.press(
      view.getByRole('button', { name: 'Уменьшить остаток Телмисартан на 1' }),
    );

    expect(onTogglePause).toHaveBeenCalledWith(course);
    expect(onEdit).toHaveBeenCalledWith(course);
    expect(onChangeStock).toHaveBeenCalledWith(course, 3);
  });

  it('supports one-tap refill presets for a new pack', async () => {
    const onChangeStock = jest.fn();
    const view = await render(
      <CabinetScreen
        courses={[course]}
        onAdd={jest.fn()}
        onChangeStock={onChangeStock}
        onDelete={jest.fn()}
        onEdit={jest.fn()}
        onTogglePause={jest.fn()}
      />,
    );

    await fireEvent.press(view.getByRole('button', { name: 'Пополнить остаток Телмисартан' }));
    await fireEvent.press(view.getByRole('button', { name: 'Добавить 30' }));

    expect(onChangeStock).toHaveBeenCalledWith(course, 34);
  });

  it('adds a new pack to what is left now, not to what was left when the sheet opened', async () => {
    const onChangeStock = jest.fn();
    const screen = (stockQuantity: number) => (
      <CabinetScreen
        courses={[{ ...course, stockQuantity }]}
        onAdd={jest.fn()}
        onChangeStock={onChangeStock}
        onDelete={jest.fn()}
        onEdit={jest.fn()}
        onTogglePause={jest.fn()}
      />
    );
    const view = await render(screen(4));
    await fireEvent.press(view.getByRole('button', { name: 'Пополнить остаток Телмисартан' }));
    // An intake is marked on the widget meanwhile.
    await view.rerender(screen(3));
    await fireEvent.press(view.getByRole('button', { name: 'Добавить 30' }));
    expect(onChangeStock).toHaveBeenCalledWith(expect.objectContaining({ id: course.id }), 33);
  });

  it('opens the course on the stock when there is none yet', async () => {
    const onEdit = jest.fn();
    const unknown = { ...course, stockQuantity: null };
    const view = await render(
      <CabinetScreen
        courses={[unknown]}
        onAdd={jest.fn()}
        onChangeStock={jest.fn()}
        onDelete={jest.fn()}
        onEdit={onEdit}
        onTogglePause={jest.fn()}
      />,
    );
    await fireEvent.press(view.getByRole('button', { name: 'Указать остаток Телмисартан' }));
    expect(onEdit).toHaveBeenCalledWith(unknown, 'stock');
  });
});
