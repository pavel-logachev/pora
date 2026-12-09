import {
  describeSchedule,
  isScheduledOn,
  isoWeekday,
  normalizeSchedule,
} from './courseSchedule';
import { formatDays, formatQuantity, formatStock, parseDoseAmount, stockDaysLeft } from './stock';

describe('course schedule', () => {
  it('knows ISO weekdays', () => {
    expect(isoWeekday('2026-07-27')).toBe(1);
    expect(isoWeekday('2026-08-02')).toBe(7);
    expect(isoWeekday('2026-12-08')).toBe(2);
  });

  it('decides which days have doses', () => {
    expect(isScheduledOn({ kind: 'daily' }, '2026-07-27', '2026-07-26')).toBe(false);
    expect(isScheduledOn({ kind: 'weekdays', weekdays: [1, 3] }, '2026-07-01', '2026-07-29')).toBe(true);
    expect(isScheduledOn({ kind: 'weekdays', weekdays: [1, 3] }, '2026-07-01', '2026-07-28')).toBe(false);
    expect(isScheduledOn({ kind: 'interval', everyDays: 3 }, '2026-07-27', '2026-07-30')).toBe(true);
    expect(isScheduledOn({ kind: 'interval', everyDays: 3 }, '2026-07-27', '2026-07-29')).toBe(false);
    const cycle = { kind: 'cycle', onDays: 21, offDays: 7 } as const;
    expect(isScheduledOn(cycle, '2026-07-01', '2026-07-21')).toBe(true);
    expect(isScheduledOn(cycle, '2026-07-01', '2026-07-22')).toBe(false);
    expect(isScheduledOn(cycle, '2026-07-01', '2026-07-29')).toBe(true);
    expect(isScheduledOn({ kind: 'asNeeded' }, '2026-07-01', '2026-07-29')).toBe(false);
  });

  it('cleans stored values and falls back to every day', () => {
    expect(normalizeSchedule(null)).toEqual({ kind: 'daily' });
    expect(normalizeSchedule({ kind: 'weekdays', weekdays: [3, 1, 1, 9] })).toEqual({
      kind: 'weekdays',
      weekdays: [1, 3],
    });
    expect(normalizeSchedule({ kind: 'weekdays', weekdays: [1, 2, 3, 4, 5, 6, 7] })).toEqual({
      kind: 'daily',
    });
    expect(normalizeSchedule({ kind: 'interval', everyDays: 1 })).toEqual({ kind: 'daily' });
  });

  it('describes schedules in plain Russian', () => {
    expect(describeSchedule({ kind: 'weekdays', weekdays: [1, 2, 3, 4, 5] })).toBe('По будням');
    expect(describeSchedule({ kind: 'weekdays', weekdays: [1, 4] })).toBe('пн, чт');
    expect(describeSchedule({ kind: 'interval', everyDays: 2 })).toBe('Через день');
    expect(describeSchedule({ kind: 'interval', everyDays: 7 })).toBe('Раз в 7 дней');
    expect(describeSchedule({ kind: 'cycle', onDays: 21, offDays: 7 })).toBe(
      '21 день прием, 7 дней перерыв',
    );
  });
});

describe('stock', () => {
  it('reads the amount from a free-text dose', () => {
    expect(parseDoseAmount('1 таблетка')).toBe(1);
    expect(parseDoseAmount('½ таблетки')).toBe(0.5);
    expect(parseDoseAmount('1½ таблетки')).toBe(1.5);
    expect(parseDoseAmount('1/4')).toBe(0.25);
    expect(parseDoseAmount('0,5 таблетки')).toBe(0.5);
    expect(parseDoseAmount('2 капсулы')).toBe(2);
    expect(parseDoseAmount('две капсулы')).toBe(2);
    expect(parseDoseAmount('по схеме')).toBeNull();
  });

  it('estimates how long the stock lasts', () => {
    expect(
      stockDaysLeft({ dose: '1 таблетка', schedule: { kind: 'daily' }, timesPerDay: 2, stockQuantity: 28 }),
    ).toBe(14);
    expect(
      stockDaysLeft({
        dose: '1 таблетка',
        schedule: { kind: 'interval', everyDays: 2 },
        timesPerDay: 1,
        stockQuantity: 10,
      }),
    ).toBe(20);
    expect(
      stockDaysLeft({ dose: 'по схеме', schedule: { kind: 'daily' }, timesPerDay: 1, stockQuantity: 10 }),
    ).toBeNull();
    expect(formatStock(9.5)).toBe('9,5');
  });

  it('agrees units with numbers', () => {
    expect(formatQuantity(4, 'капсул')).toBe('4 капсулы');
    expect(formatQuantity(1, 'таблеток')).toBe('1 таблетка');
    expect(formatQuantity(11, 'таблеток')).toBe('11 таблеток');
    expect(formatQuantity(9.5, 'таблеток')).toBe('9,5 таблетки');
    expect(formatQuantity(120, 'мл')).toBe('120 мл');
    expect(formatDays(2)).toBe('2 дня');
  });
});
