/**
 * Builds a demo database for store screenshots and manual checks on an emulator.
 *
 *   PORA_SEED_OUT=C:/path/pora.db PORA_SEED_TODAY=2026-12-08 npx jest tools/demo
 *
 * Then push it into a debug build:
 *   adb push pora.db /data/local/tmp/pora.db
 *   adb shell run-as net.logachev.pora cp /data/local/tmp/pora.db files/SQLite/pora.db
 *
 * Without PORA_SEED_OUT the suite is skipped, so the regular test run ignores it.
 */
import { existsSync, unlinkSync } from 'node:fs';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import type { SQLiteDatabase } from 'expo-sqlite';

import { migrateDatabase } from '../../src/data/database';
import { createSqliteAppRepository } from '../../src/data/sqliteAppRepository';
import type { MedicationCourse } from '../../src/domain/medicationCourse';
import { isScheduledOn } from '../../src/domain/courseSchedule';
import { courseSchedule } from '../../src/domain/medicationCourse';

class NodeSqliteAdapter {
  constructor(private readonly database: DatabaseSync) {}

  async execAsync(source: string) {
    this.database.exec(source);
  }

  async runAsync(source: string, ...params: unknown[]) {
    const result = this.prepare(source).run(...this.bindable(params));
    return { changes: Number(result.changes), lastInsertRowId: Number(result.lastInsertRowid) };
  }

  async getFirstAsync<T>(source: string, ...params: unknown[]): Promise<T | null> {
    return (this.prepare(source).get(...this.bindable(params)) as T | undefined) ?? null;
  }

  async getAllAsync<T>(source: string, ...params: unknown[]): Promise<T[]> {
    return this.prepare(source).all(...this.bindable(params)) as T[];
  }

  async withTransactionAsync(task: () => Promise<void>) {
    this.database.exec('BEGIN');
    try {
      await task();
      this.database.exec('COMMIT');
    } catch (error) {
      this.database.exec('ROLLBACK');
      throw error;
    }
  }

  private prepare(source: string): StatementSync {
    return this.database.prepare(source);
  }

  private bindable(values: unknown[]) {
    return values as Array<string | number | bigint | null | Uint8Array>;
  }
}

const out = process.env.PORA_SEED_OUT;
const today = process.env.PORA_SEED_TODAY ?? '2026-12-08';
/** Minutes of the current moment on `today`: doses after it stay open. */
const nowMinutes = Number(process.env.PORA_SEED_NOW_MINUTES ?? 13 * 60 + 30);
const suite = out ? describe : describe.skip;

function shift(dayKey: string, days: number) {
  const [year, month, day] = dayKey.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return date.toISOString().slice(0, 10);
}

function localIso(dayKey: string, minutes: number) {
  const [year, month, day] = dayKey.split('-').map(Number);
  return new Date(year, month - 1, day, Math.floor(minutes / 60), minutes % 60).toISOString();
}

suite('demo database', () => {
  it('writes a realistic month of courses and intakes', async () => {
    if (existsSync(out!)) unlinkSync(out!);
    const native = new DatabaseSync(out!);
    const database = new NodeSqliteAdapter(native) as unknown as SQLiteDatabase;
    await migrateDatabase(database);
    let id = 0;
    const repository = createSqliteAppRepository(database, {
      createId: () => `demo-${String(++id).padStart(4, '0')}`,
      now: () => new Date(localIso(shift(today, -40), 600)),
    });

    const start = shift(today, -40);
    const courses: MedicationCourse[] = [];
    courses.push(
      await repository.createCourse({
        medicationName: 'Телмисартан',
        strength: '40 мг',
        dose: '1 таблетка',
        foodRelation: 'после завтрака',
        startDay: start,
        endDay: null,
        scheduledMinutes: [8 * 60],
        stockQuantity: null,
        stockUnit: 'таблеток',
        lowStockThreshold: 7,
      }),
      await repository.createCourse({
        medicationName: 'Магне B6',
        dose: '2 таблетки',
        foodRelation: 'во время еды',
        startDay: shift(today, -16),
        endDay: shift(today, 14),
        scheduledMinutes: [13 * 60, 20 * 60],
        stockQuantity: null,
        stockUnit: 'таблеток',
        lowStockThreshold: 10,
      }),
      await repository.createCourse({
        medicationName: 'Аторвастатин',
        strength: '20 мг',
        dose: '1 таблетка',
        foodRelation: '',
        startDay: start,
        endDay: null,
        scheduledMinutes: [21 * 60],
        stockQuantity: null,
        stockUnit: 'таблеток',
        lowStockThreshold: 7,
      }),
      await repository.createCourse({
        medicationName: 'Витамин D3',
        strength: '2000 МЕ',
        dose: '1 капсула',
        foodRelation: 'во время еды',
        startDay: start,
        endDay: null,
        schedule: { kind: 'weekdays', weekdays: [1, 4] },
        scheduledMinutes: [9 * 60],
        stockQuantity: null,
        stockUnit: 'капсул',
        lowStockThreshold: 2,
      }),
      await repository.createCourse({
        medicationName: 'Ибупрофен',
        strength: '200 мг',
        dose: '1 таблетка',
        foodRelation: 'после еды',
        startDay: start,
        endDay: null,
        schedule: { kind: 'asNeeded' },
        scheduledMinutes: [],
        stockQuantity: null,
        stockUnit: 'таблеток',
        lowStockThreshold: null,
      }),
    );

    // A month of honest history: mostly on time, a forgotten evening now and then, one skipped day.
    const forgotten = new Set([`${shift(today, -9)}:${21 * 60}`, `${shift(today, -4)}:${20 * 60}`]);
    const skippedDay = shift(today, -12);
    let eventNumber = 0;
    for (let offset = 39; offset >= 0; offset -= 1) {
      const day = shift(today, -offset);
      for (const course of courses) {
        if (course.endDay && course.endDay < day) continue;
        if (course.startDay > day) continue;
        if (!isScheduledOn(courseSchedule(course), course.startDay, day)) continue;
        for (const time of course.scheduledTimes) {
          if (offset === 0 && time.scheduledMinutes > nowMinutes - 20) continue;
          if (forgotten.has(`${day}:${time.scheduledMinutes}`)) continue;
          const late = (eventNumber * 7) % 13;
          eventNumber += 1;
          await repository.appendMedicationEvent({
            id: `demo-event-${eventNumber}`,
            type: day === skippedDay && course.medicationName === 'Магне B6' ? 'skipped' : 'taken',
            doseId: time.id,
            dayKey: day,
            recordedAt: localIso(day, time.scheduledMinutes + late),
          });
        }
      }
    }
    const ibuprofen = courses[4];
    for (const [offset, minutes] of [
      [-6, 15 * 60 + 10],
      [-2, 11 * 60 + 40],
      [0, 10 * 60 + 5],
    ] as const) {
      eventNumber += 1;
      await repository.appendMedicationEvent({
        id: `demo-event-${eventNumber}`,
        type: 'taken',
        doseId: `as-needed:${ibuprofen.id}`,
        courseId: ibuprofen.id,
        dayKey: shift(today, offset),
        recordedAt: localIso(shift(today, offset), minutes),
      });
    }

    // Stock as it is at home today; the atorvastatin is running out.
    const stock: Record<string, number> = {
      Телмисартан: 23,
      'Магне B6': 46,
      Аторвастатин: 5,
      'Витамин D3': 54,
      Ибупрофен: 17,
    };
    for (const course of courses) {
      native
        .prepare('UPDATE medications SET stock_quantity = ? WHERE id = ?')
        .run(stock[course.medicationName], course.medicationId);
    }
    await repository.setSetting('repeatMinutes', '15');

    const saved = await repository.listCourses();
    expect(saved).toHaveLength(5);
    expect(saved.find(({ medicationName }) => medicationName === 'Аторвастатин')?.stockQuantity).toBe(5);
    native.close();
  });
});
