import { scheduleDensity, type CourseSchedule } from './courseSchedule';

const fractions: Record<string, number> = {
  '½': 0.5,
  '¼': 0.25,
  '¾': 0.75,
  '⅓': 1 / 3,
  '⅔': 2 / 3,
};

/**
 * Reads the amount taken at once from free text such as «1 таблетка», «½ таблетки», «1/2», «0,5» or «2 капсулы».
 * Returns null when the text has no number: then the stock is not touched automatically.
 */
export function parseDoseAmount(dose: string): number | null {
  const text = dose.trim().toLowerCase().replace(',', '.');
  if (!text) return null;
  const mixed = /^(\d+)\s*([½¼¾⅓⅔])/.exec(text);
  if (mixed) return Number(mixed[1]) + fractions[mixed[2]];
  const glyph = /^([½¼¾⅓⅔])/.exec(text);
  if (glyph) return fractions[glyph[1]];
  const fraction = /^(\d+)\s*\/\s*(\d+)/.exec(text);
  if (fraction && Number(fraction[2]) > 0) {
    return Number(fraction[1]) / Number(fraction[2]);
  }
  const plain = /^(\d+(?:\.\d+)?)/.exec(text);
  if (plain) {
    const value = Number(plain[1]);
    return value > 0 ? value : null;
  }
  if (/^(одн|одна|один|одну)/.test(text)) return 1;
  if (/^(две|два)/.test(text)) return 2;
  if (/^(пол|половин)/.test(text)) return 0.5;
  return null;
}

export interface StockForecastInput {
  dose: string;
  schedule: CourseSchedule;
  timesPerDay: number;
  stockQuantity: number | null;
}

/** How many days the current stock lasts on this schedule, or null when it cannot be estimated. */
export function stockDaysLeft(input: StockForecastInput): number | null {
  if (input.stockQuantity === null) return null;
  const amount = parseDoseAmount(input.dose);
  const perDay = (amount ?? 0) * input.timesPerDay * scheduleDensity(input.schedule);
  if (!amount || perDay <= 0) return null;
  return Math.floor(input.stockQuantity / perDay);
}

/** Rounds stock to at most two decimals so repeated halves do not leave 0.49999. */
export function roundStock(value: number): number {
  return Math.max(0, Math.round(value * 100) / 100);
}

export function formatStock(value: number): string {
  const rounded = roundStock(value);
  return Number.isInteger(rounded)
    ? String(rounded)
    : String(rounded).replace('.', ',');
}

/** Forms for 1 / 2–4 / 5+ of the units the app offers; the stored unit is the «many» form. */
const unitForms: Record<string, [string, string, string]> = {
  таблеток: ['таблетка', 'таблетки', 'таблеток'],
  капсул: ['капсула', 'капсулы', 'капсул'],
  свечей: ['свеча', 'свечи', 'свечей'],
  пастилок: ['пастилка', 'пастилки', 'пастилок'],
  пакетиков: ['пакетик', 'пакетика', 'пакетиков'],
  ампул: ['ампула', 'ампулы', 'ампул'],
  флаконов: ['флакон', 'флакона', 'флаконов'],
  доз: ['доза', 'дозы', 'доз'],
  шприцев: ['шприц', 'шприца', 'шприцев'],
  'шприц-ручек': ['шприц-ручка', 'шприц-ручки', 'шприц-ручек'],
  ингаляций: ['ингаляция', 'ингаляции', 'ингаляций'],
  капель: ['капля', 'капли', 'капель'],
  штук: ['штука', 'штуки', 'штук'],
};

export function pluralForm(count: number, forms: [string, string, string]): string {
  if (!Number.isInteger(count)) return forms[1];
  const mod10 = Math.abs(count) % 10;
  const mod100 = Math.abs(count) % 100;
  if (mod10 === 1 && mod100 !== 11) return forms[0];
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return forms[1];
  return forms[2];
}

/** «1 таблетка», «4 капсулы», «9,5 таблетки», «120 мл». Unknown units are left as typed. */
export function formatQuantity(value: number, unit: string | null | undefined): string {
  const amount = formatStock(value);
  const trimmed = unit?.trim();
  if (!trimmed) return amount;
  const forms = unitForms[trimmed.toLowerCase()];
  return `${amount} ${forms ? pluralForm(roundStock(value), forms) : trimmed}`;
}

/** «на 1 день», «на 3 дня», «на 12 дней». */
export function formatDays(days: number): string {
  return `${days} ${pluralForm(days, ['день', 'дня', 'дней'])}`;
}
