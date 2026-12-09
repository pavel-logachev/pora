import { DatabaseSync, type StatementSync } from 'node:sqlite';
import type { SQLiteDatabase } from 'expo-sqlite';

import { migrateDatabase } from './database';
import { createSqliteAppRepository } from './sqliteAppRepository';

class NodeSqliteAdapter {
  constructor(private readonly database: DatabaseSync) {}

  async execAsync(source: string) {
    this.database.exec(source);
  }

  async runAsync(source: string, ...params: unknown[]) {
    const result = this.prepare(source).run(...this.bindable(params));
    return {
      changes: Number(result.changes),
      lastInsertRowId: Number(result.lastInsertRowid),
    };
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

describe('SQLite app repository', () => {
  it('persists courses and intake events and exposes an idempotent sync outbox', async () => {
    const nativeDatabase = new DatabaseSync(':memory:');
    const database = new NodeSqliteAdapter(
      nativeDatabase,
    ) as unknown as SQLiteDatabase;
    await migrateDatabase(database);

    let id = 0;
    const createId = () => `generated-id-${++id}`;
    const now = () => new Date('2026-07-28T06:00:00.000Z');
    const repository = createSqliteAppRepository(database, { createId, now });

    const created = await repository.createCourse({
      medicationName: 'Телмисартан',
      strength: '40 мг',
      dose: '1 таблетка',
      foodRelation: 'после завтрака',
      startDay: '2026-07-28',
      endDay: null,
      scheduledMinutes: [540, 1260],
      stockQuantity: 28,
      stockUnit: 'таблеток',
      lowStockThreshold: 5,
    });

    const restartedRepository = createSqliteAppRepository(database, {
      createId,
      now,
    });
    await restartedRepository.appendMedicationEvent({
      id: 'intake-event-1',
      type: 'taken',
      doseId: created.scheduledTimes[0].id,
      dayKey: '2026-07-28',
      recordedAt: '2026-07-28T06:05:00.000Z',
    });

    // The intake lowers the stock by one tablet.
    expect(await restartedRepository.listCourses()).toEqual([
      { ...created, stockQuantity: 27, updatedAt: '2026-07-28T06:00:00.000Z' },
    ]);
    expect(await restartedRepository.loadMedicationEvents()).toEqual([
      {
        id: 'intake-event-1',
        type: 'taken',
        doseId: created.scheduledTimes[0].id,
        dayKey: '2026-07-28',
        recordedAt: '2026-07-28T06:05:00.000Z',
        courseId: created.id,
        medicationName: 'Телмисартан',
        strength: '40 мг',
        dose: '1 таблетка',
        stockDelta: -1,
      },
    ]);

    // A repeated delivery of the same action and a second «taken» for the same dose change nothing.
    await restartedRepository.appendMedicationEvent({
      id: 'intake-event-1',
      type: 'taken',
      doseId: created.scheduledTimes[0].id,
      dayKey: '2026-07-28',
      recordedAt: '2026-07-28T06:05:00.000Z',
    });
    await restartedRepository.appendMedicationEvent({
      id: 'intake-event-dup',
      type: 'taken',
      doseId: created.scheduledTimes[0].id,
      dayKey: '2026-07-28',
      recordedAt: '2026-07-28T06:15:00.000Z',
    });
    expect((await restartedRepository.listCourses())[0]?.stockQuantity).toBe(27);
    expect(await restartedRepository.loadMedicationEvents()).toHaveLength(1);

    const pending = await restartedRepository.listPendingSyncEvents();
    expect(pending.map(({ eventType }) => eventType).sort()).toEqual([
      'course.saved',
      'course.saved',
      'intake.taken',
    ]);

    await restartedRepository.markSyncEventsSynced(
      pending.map(({ eventId }) => eventId),
      42,
    );
    expect(await restartedRepository.listPendingSyncEvents()).toEqual([]);

    const updated = await restartedRepository.updateCourse(created.id, {
      medicationName: 'Телмисартан',
      strength: '40 мг',
      dose: '1 таблетка',
      foodRelation: 'после завтрака',
      startDay: '2026-07-28',
      endDay: null,
      scheduledMinutes: [540],
      stockQuantity: 17,
      stockUnit: 'таблеток',
      lowStockThreshold: 5,
    });
    await restartedRepository.setCoursePaused(updated.id, true);

    expect(await restartedRepository.listCourses()).toEqual([
      expect.objectContaining({
        id: created.id,
        isPaused: true,
        stockQuantity: 17,
        scheduledTimes: [created.scheduledTimes[0]],
      }),
    ]);

    await restartedRepository.deleteCourse(created.id);
    expect(await restartedRepository.listCourses()).toEqual([]);
    expect(await restartedRepository.loadMedicationEvents()).toEqual([
      expect.objectContaining({
        id: 'intake-event-1',
        medicationName: 'Телмисартан',
        strength: '40 мг',
        dose: '1 таблетка',
      }),
    ]);

    nativeDatabase.close();
  });

  it('restores the stock on undo and records «as needed» intakes and schedules', async () => {
    const nativeDatabase = new DatabaseSync(':memory:');
    const database = new NodeSqliteAdapter(nativeDatabase) as unknown as SQLiteDatabase;
    await migrateDatabase(database);
    let id = 0;
    const repository = createSqliteAppRepository(database, {
      createId: () => `id-${++id}`,
      now: () => new Date('2026-07-28T06:00:00.000Z'),
    });

    const weekly = await repository.createCourse({
      medicationName: 'Метотрексат',
      dose: '½ таблетки',
      startDay: '2026-07-27',
      endDay: null,
      schedule: { kind: 'weekdays', weekdays: [1] },
      scheduledMinutes: [600],
      stockQuantity: 10,
      stockUnit: 'таблеток',
      lowStockThreshold: 2,
    });
    const painkiller = await repository.createCourse({
      medicationName: 'Ибупрофен',
      dose: '1 таблетка',
      startDay: '2026-07-28',
      endDay: null,
      schedule: { kind: 'asNeeded' },
      scheduledMinutes: [540],
      stockQuantity: 20,
      stockUnit: 'таблеток',
      lowStockThreshold: null,
    });
    expect(weekly.schedule).toEqual({ kind: 'weekdays', weekdays: [1] });
    expect(painkiller.schedule).toEqual({ kind: 'asNeeded' });
    expect(painkiller.scheduledTimes).toEqual([]);

    await repository.appendMedicationEvent({
      id: 'half',
      type: 'taken',
      doseId: weekly.scheduledTimes[0].id,
      dayKey: '2026-07-27',
      recordedAt: '2026-07-28T06:01:00.000Z',
    });
    await repository.appendMedicationEvent({
      id: 'pain-1',
      type: 'taken',
      doseId: `as-needed:${painkiller.id}`,
      courseId: painkiller.id,
      dayKey: '2026-07-28',
      recordedAt: '2026-07-28T06:02:00.000Z',
    });
    await repository.appendMedicationEvent({
      id: 'pain-2',
      type: 'taken',
      doseId: `as-needed:${painkiller.id}`,
      courseId: painkiller.id,
      dayKey: '2026-07-28',
      recordedAt: '2026-07-28T10:02:00.000Z',
    });
    let courses = await repository.listCourses();
    expect(courses.find(({ id }) => id === weekly.id)?.stockQuantity).toBe(9.5);
    expect(courses.find(({ id }) => id === painkiller.id)?.stockQuantity).toBe(18);

    await repository.appendMedicationEvent({
      id: 'undo-half',
      type: 'undone',
      targetEventId: 'half',
      dayKey: '2026-07-27',
      recordedAt: '2026-07-28T06:03:00.000Z',
    });
    courses = await repository.listCourses();
    expect(courses.find(({ id }) => id === weekly.id)?.stockQuantity).toBe(10);

    // Switching a non-daily schedule back to daily clears the stored schedule.
    await repository.updateCourse(weekly.id, {
      medicationName: 'Метотрексат',
      dose: '½ таблетки',
      startDay: '2026-07-27',
      endDay: null,
      schedule: { kind: 'daily' },
      scheduledMinutes: [600],
      stockQuantity: 10,
      stockUnit: 'таблеток',
      lowStockThreshold: 2,
    });
    const refreshedWeekly = (await repository.listCourses()).find(({ id }) => id === weekly.id);
    expect(refreshedWeekly?.schedule).toBeUndefined();

    // Settings live only on the device.
    expect(await repository.getSetting('repeatMinutes')).toBeNull();
    await repository.setSetting('repeatMinutes', '15');
    expect(await repository.getSetting('repeatMinutes')).toBe('15');

    nativeDatabase.close();
  });
});
