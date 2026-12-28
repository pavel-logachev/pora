import { randomUUID } from 'expo-crypto';
import type { SQLiteDatabase } from 'expo-sqlite';

import { normalizeSchedule, type CourseSchedule } from '../domain/courseSchedule';
import { parseDoseAmount, roundStock } from '../domain/stock';
import {
  catalogReferenceKeys,
  normalizeCourseInput,
  type MedicationCatalogReference,
  type MedicationCourse,
  type NewMedicationCourseInput,
} from '../domain/medicationCourse';
import { projectMedicationDay, type MedicationEvent } from '../domain/medicationDay';
import type {
  AppRepository,
  RemoteSyncEvent,
  SyncEventRecord,
} from './appRepository';

interface CourseRow {
  id: string;
  medication_id: string;
  medication_name: string;
  strength: string | null;
  form: string | null;
  catalog_source: string | null;
  catalog_version: string | null;
  catalog_item_uuid: string | null;
  catalog_item_code: string | null;
  inn: string | null;
  registration_number: string | null;
  manufacturer: string | null;
  stock_quantity: number | null;
  stock_unit: string | null;
  low_stock_threshold: number | null;
  dose: string;
  food_relation: string | null;
  start_day: string;
  end_day: string | null;
  schedule_json: string | null;
  is_paused: number;
  created_at: string;
  updated_at: string;
}

interface CourseTimeRow {
  id: string;
  course_id: string;
  scheduled_minutes: number;
}

interface EventRow {
  event_id: string;
  event_type: string;
  aggregate_id: string;
  occurred_at: string;
  payload_json: string;
  sync_status: 'pending' | 'synced';
  server_sequence: number | null;
}

export interface AppRepositoryDependencies {
  createId?: () => string;
  now?: () => Date;
}

function asPayload(value: unknown): Record<string, unknown> {
  return JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
}

function parsePayload(value: string): Record<string, unknown> {
  const parsed = JSON.parse(value) as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Повреждена локальная запись события');
  }
  return parsed as Record<string, unknown>;
}

async function writeCourseProjection(
  db: SQLiteDatabase,
  course: MedicationCourse,
): Promise<void> {
  // Older sync payloads carry no form and no catalog reference; those columns then become NULL.
  await db.runAsync(
    `INSERT INTO medications (
      id, name, strength, form, stock_quantity, stock_unit, low_stock_threshold,
      catalog_source, catalog_version, catalog_item_uuid, catalog_item_code,
      inn, registration_number, manufacturer, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      strength = excluded.strength,
      form = excluded.form,
      stock_quantity = excluded.stock_quantity,
      stock_unit = excluded.stock_unit,
      low_stock_threshold = excluded.low_stock_threshold,
      catalog_source = excluded.catalog_source,
      catalog_version = excluded.catalog_version,
      catalog_item_uuid = excluded.catalog_item_uuid,
      catalog_item_code = excluded.catalog_item_code,
      inn = excluded.inn,
      registration_number = excluded.registration_number,
      manufacturer = excluded.manufacturer,
      is_archived = 0,
      updated_at = excluded.updated_at`,
    course.medicationId,
    course.medicationName,
    course.strength ?? null,
    course.form ?? null,
    course.stockQuantity,
    course.stockUnit,
    course.lowStockThreshold,
    course.catalogSource ?? null,
    course.catalogVersion ?? null,
    course.catalogItemUuid ?? null,
    course.catalogItemCode ?? null,
    course.inn ?? null,
    course.registrationNumber ?? null,
    course.manufacturer ?? null,
    course.createdAt,
    course.updatedAt,
  );

  await db.runAsync(
    `INSERT INTO courses (
      id, medication_id, dose, food_relation, start_day, end_day,
      schedule_json, is_paused, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      medication_id = excluded.medication_id,
      dose = excluded.dose,
      food_relation = excluded.food_relation,
      start_day = excluded.start_day,
      end_day = excluded.end_day,
      schedule_json = excluded.schedule_json,
      is_paused = excluded.is_paused,
      updated_at = excluded.updated_at`,
    course.id,
    course.medicationId,
    course.dose,
    course.foodRelation ?? null,
    course.startDay,
    course.endDay,
    course.schedule && course.schedule.kind !== 'daily'
      ? JSON.stringify(normalizeSchedule(course.schedule))
      : null,
    course.isPaused ? 1 : 0,
    course.createdAt,
    course.updatedAt,
  );

  await db.runAsync('DELETE FROM course_times WHERE course_id = ?', course.id);
  for (const time of course.scheduledTimes) {
    await db.runAsync(
      `INSERT INTO course_times (id, course_id, scheduled_minutes)
       VALUES (?, ?, ?)`,
      time.id,
      course.id,
      time.scheduledMinutes,
    );
  }
}

async function insertDomainEvent(
  db: SQLiteDatabase,
  event: {
    eventId: string;
    eventType: string;
    aggregateId: string;
    occurredAt: string;
    payload: Record<string, unknown>;
    syncStatus: 'pending' | 'synced';
    serverSequence?: number | null;
  },
): Promise<void> {
  await db.runAsync(
    `INSERT INTO domain_events (
      event_id, event_type, aggregate_id, occurred_at, payload_json,
      sync_status, server_sequence
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(event_id) DO UPDATE SET
      sync_status = CASE
        WHEN excluded.sync_status = 'synced' THEN 'synced'
        ELSE domain_events.sync_status
      END,
      server_sequence = COALESCE(excluded.server_sequence, domain_events.server_sequence)`,
    event.eventId,
    event.eventType,
    event.aggregateId,
    event.occurredAt,
    JSON.stringify(event.payload),
    event.syncStatus,
    event.serverSequence ?? null,
  );
}

function catalogFieldsOf(input: NewMedicationCourseInput): MedicationCatalogReference & { form?: string } {
  return {
    ...(input.form ? { form: input.form } : {}),
    ...Object.fromEntries(
      catalogReferenceKeys
        .filter((key) => input[key])
        .map((key) => [key, input[key]]),
    ),
  };
}

const clearedCatalogFields = {
  form: undefined,
  catalogSource: undefined,
  catalogVersion: undefined,
  catalogItemUuid: undefined,
  catalogItemCode: undefined,
  inn: undefined,
  registrationNumber: undefined,
  manufacturer: undefined,
} as const;

/** Daily courses keep no schedule field, exactly like courses saved before 2.0. */
function scheduleField(value: unknown): { schedule?: CourseSchedule } {
  const schedule = normalizeSchedule(value);
  return schedule.kind === 'daily' ? {} : { schedule };
}

function safeJson(value: string): unknown {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return null;
  }
}

function rowToCourse(row: CourseRow, times: CourseTimeRow[]): MedicationCourse {
  return {
    id: row.id,
    medicationId: row.medication_id,
    medicationName: row.medication_name,
    ...(row.strength ? { strength: row.strength } : {}),
    ...(row.form ? { form: row.form } : {}),
    ...(row.catalog_source ? { catalogSource: row.catalog_source } : {}),
    ...(row.catalog_version ? { catalogVersion: row.catalog_version } : {}),
    ...(row.catalog_item_uuid ? { catalogItemUuid: row.catalog_item_uuid } : {}),
    ...(row.catalog_item_code ? { catalogItemCode: row.catalog_item_code } : {}),
    ...(row.inn ? { inn: row.inn } : {}),
    ...(row.registration_number
      ? { registrationNumber: row.registration_number }
      : {}),
    ...(row.manufacturer ? { manufacturer: row.manufacturer } : {}),
    dose: row.dose,
    ...(row.food_relation ? { foodRelation: row.food_relation } : {}),
    startDay: row.start_day,
    endDay: row.end_day,
    ...scheduleField(row.schedule_json ? safeJson(row.schedule_json) : null),
    isPaused: row.is_paused === 1,
    scheduledTimes: times
      .filter(({ course_id }) => course_id === row.id)
      .map(({ id, scheduled_minutes }) => ({
        id,
        scheduledMinutes: scheduled_minutes,
      }))
      .sort((left, right) => left.scheduledMinutes - right.scheduledMinutes),
    stockQuantity: row.stock_quantity,
    stockUnit: row.stock_unit,
    lowStockThreshold: row.low_stock_threshold,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function createSqliteAppRepository(
  db: SQLiteDatabase,
  dependencies: AppRepositoryDependencies = {},
): AppRepository {
  const createId = dependencies.createId ?? randomUUID;
  const now = dependencies.now ?? (() => new Date());
  let writeQueue: Promise<void> = Promise.resolve();

  function enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const queued = writeQueue.then(operation, operation);
    writeQueue = queued.then(
      () => undefined,
      () => undefined,
    );
    return queued;
  }

  async function listCourses(): Promise<MedicationCourse[]> {
    const [courses, times] = await Promise.all([
      db.getAllAsync<CourseRow>(
        `SELECT
          c.id, c.medication_id, m.name AS medication_name, m.strength, m.form,
          m.catalog_source, m.catalog_version, m.catalog_item_uuid,
          m.catalog_item_code, m.inn, m.registration_number, m.manufacturer,
          m.stock_quantity, m.stock_unit, m.low_stock_threshold,
          c.dose, c.food_relation, c.start_day, c.end_day, c.schedule_json, c.is_paused,
          c.created_at, c.updated_at
        FROM courses c
        JOIN medications m ON m.id = c.medication_id
        WHERE m.is_archived = 0
        ORDER BY m.name COLLATE NOCASE, c.created_at`,
      ),
      db.getAllAsync<CourseTimeRow>(
        `SELECT id, course_id, scheduled_minutes
         FROM course_times
         ORDER BY scheduled_minutes`,
      ),
    ]);
    return courses.map((course) => rowToCourse(course, times));
  }

  async function saveCourseInternal(course: MedicationCourse): Promise<void> {
    await db.withTransactionAsync(async () => {
      await writeCourseProjection(db, course);
      await insertDomainEvent(db, {
        eventId: createId(),
        eventType: 'course.saved',
        aggregateId: course.id,
        occurredAt: course.updatedAt,
        payload: asPayload(course),
        syncStatus: 'pending',
      });
    });
  }

  async function loadEvents(): Promise<MedicationEvent[]> {
    const rows = await db.getAllAsync<EventRow>(
      `SELECT event_id, event_type, aggregate_id, occurred_at, payload_json,
              sync_status, server_sequence
       FROM domain_events
       WHERE event_type LIKE 'intake.%'
       ORDER BY occurred_at, event_id`,
    );
    return rows.map(({ payload_json }) => parsePayload(payload_json) as unknown as MedicationEvent);
  }

  async function getSetting(key: string): Promise<string | null> {
    const row = await db.getFirstAsync<{ value: string }>(
      'SELECT value FROM app_settings WHERE key = ?',
      key,
    );
    return row?.value ?? null;
  }

  return {
    createCourse(input) {
      return enqueue(async () => {
        const normalized = normalizeCourseInput(input);
        const timestamp = now().toISOString();
        const course: MedicationCourse = {
          id: createId(),
          medicationId: createId(),
          medicationName: normalized.medicationName,
          ...(normalized.strength ? { strength: normalized.strength } : {}),
          ...catalogFieldsOf(normalized),
          dose: normalized.dose,
          ...(normalized.foodRelation
            ? { foodRelation: normalized.foodRelation }
            : {}),
          startDay: normalized.startDay,
          endDay: normalized.endDay,
          ...scheduleField(normalized.schedule),
          isPaused: false,
          scheduledTimes: normalized.scheduledMinutes.map((scheduledMinutes) => ({
            id: createId(),
            scheduledMinutes,
          })),
          stockQuantity: normalized.stockQuantity,
          stockUnit: normalized.stockUnit,
          lowStockThreshold: normalized.lowStockThreshold,
          createdAt: timestamp,
          updatedAt: timestamp,
        };
        await saveCourseInternal(course);
        return course;
      });
    },

    updateCourse(courseId, input, opened) {
      return enqueue(async () => {
        const existing = (await listCourses()).find(({ id }) => id === courseId);
        if (!existing) throw new Error('Курс не найден');
        const normalized = normalizeCourseInput(input);
        const previousTimes = new Map(
          existing.scheduledTimes.map((time) => [time.scheduledMinutes, time.id]),
        );
        const { schedule: _previousSchedule, ...existingBase } = existing;
        const course: MedicationCourse = {
          ...existingBase,
          medicationName: normalized.medicationName,
          ...(normalized.strength
            ? { strength: normalized.strength }
            : { strength: undefined }),
          // Editing replaces the whole reference: a name changed by hand must not keep a stale catalog entry.
          ...clearedCatalogFields,
          ...catalogFieldsOf(normalized),
          dose: normalized.dose,
          ...(normalized.foodRelation
            ? { foodRelation: normalized.foodRelation }
            : { foodRelation: undefined }),
          startDay: normalized.startDay,
          endDay: normalized.endDay,
          ...scheduleField(normalized.schedule),
          scheduledTimes: normalized.scheduledMinutes.map((scheduledMinutes) => ({
            id: previousTimes.get(scheduledMinutes) ?? createId(),
            scheduledMinutes,
          })),
          stockQuantity:
            opened && opened.stockQuantity === normalized.stockQuantity
              ? existing.stockQuantity
              : normalized.stockQuantity,
          stockUnit: normalized.stockUnit,
          lowStockThreshold: normalized.lowStockThreshold,
          updatedAt: now().toISOString(),
        };
        await saveCourseInternal(course);
        return course;
      });
    },

    saveCourse(course) {
      return enqueue(() => saveCourseInternal(course));
    },

    setCoursePaused(courseId, isPaused) {
      return enqueue(async () => {
        const course = (await listCourses()).find(({ id }) => id === courseId);
        if (!course) throw new Error('Курс не найден');
        await saveCourseInternal({
          ...course,
          isPaused,
          updatedAt: now().toISOString(),
        });
      });
    },

    deleteCourse(courseId) {
      return enqueue(async () => {
        const timestamp = now().toISOString();
        await db.withTransactionAsync(async () => {
          await db.runAsync('DELETE FROM courses WHERE id = ?', courseId);
          await insertDomainEvent(db, {
            eventId: createId(),
            eventType: 'course.deleted',
            aggregateId: courseId,
            occurredAt: timestamp,
            payload: { courseId },
            syncStatus: 'pending',
          });
        });
      });
    },

    listCourses,

    loadMedicationEvents: loadEvents,

    loadReminderState() {
      return enqueue(async () => {
        const [courses, events, repeatMinutes] = await Promise.all([
          listCourses(),
          loadEvents(),
          getSetting('repeatMinutes'),
        ]);
        return { courses, events, repeatMinutes };
      });
    },

    appendMedicationEvent(event) {
      return enqueue(async () => {
        // A notification action can be delivered twice; the second copy must not touch the stock again.
        const existing = await db.getFirstAsync<{ event_id: string }>(
          'SELECT event_id FROM domain_events WHERE event_id = ?',
          event.id,
        );
        if (existing) return;

        // The same scheduled dose can be answered from the reminder, its repeat and the app. Only the first
        // answer counts until it is undone, so the stock is never charged twice.
        if (
          (event.type === 'taken' || event.type === 'skipped') &&
          !event.doseId.startsWith('as-needed:')
        ) {
          const history = await loadEvents();
          const state = projectMedicationDay(
            [{ id: event.doseId, medicationName: '', dose: '', scheduledMinutes: 0 }],
            history,
            event.dayKey,
          );
          const status = state.doses[0]?.status;
          if (status === 'taken' || status === 'skipped') return;
        }

        const courses = await listCourses();
        let payload: MedicationEvent = event;
        let stockCourse: MedicationCourse | undefined;
        let stockDelta = 0;

        if (event.type !== 'undone') {
          const course = courses.find(
            (candidate) =>
              candidate.id === event.courseId ||
              event.doseId === `as-needed:${candidate.id}` ||
              candidate.scheduledTimes.some((time) => time.id === event.doseId),
          );
          if (course) {
            payload = {
              ...event,
              courseId: course.id,
              medicationName: course.medicationName,
              ...(course.strength ? { strength: course.strength } : {}),
              dose: course.dose,
            };
            const amount = parseDoseAmount(course.dose);
            if (event.type === 'taken' && course.stockQuantity !== null && amount) {
              stockCourse = course;
              // What really comes off: an undo must not add a tablet that was not there.
              const left = roundStock(course.stockQuantity - amount);
              stockDelta = -roundStock(course.stockQuantity - left);
              payload = { ...payload, stockDelta };
            }
          }
        } else {
          const target = await db.getFirstAsync<{ payload_json: string }>(
            'SELECT payload_json FROM domain_events WHERE event_id = ?',
            event.targetEventId,
          );
          if (target) {
            const targetPayload = parsePayload(target.payload_json);
            if (
              typeof targetPayload.stockDelta === 'number' &&
              typeof targetPayload.courseId === 'string'
            ) {
              stockCourse = courses.find(({ id }) => id === targetPayload.courseId);
              stockDelta = -targetPayload.stockDelta;
            }
          }
        }

        await db.withTransactionAsync(async () => {
          await insertDomainEvent(db, {
            eventId: event.id,
            eventType: `intake.${event.type}`,
            aggregateId:
              event.type === 'undone' ? event.targetEventId : event.doseId,
            occurredAt: event.recordedAt,
            payload: asPayload(payload),
            syncStatus: 'pending',
          });
          if (stockCourse && stockDelta && stockCourse.stockQuantity !== null) {
            const updated: MedicationCourse = {
              ...stockCourse,
              stockQuantity: roundStock(stockCourse.stockQuantity + stockDelta),
              updatedAt: now().toISOString(),
            };
            await writeCourseProjection(db, updated);
            await insertDomainEvent(db, {
              eventId: createId(),
              eventType: 'course.saved',
              aggregateId: updated.id,
              occurredAt: updated.updatedAt,
              payload: asPayload(updated),
              syncStatus: 'pending',
            });
          }
        });
      });
    },

    getSetting,

    setSetting(key, value) {
      return enqueue(async () => {
        await db.runAsync(
          `INSERT INTO app_settings (key, value) VALUES (?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
          key,
          value,
        );
      });
    },

    async listPendingSyncEvents(limit = 200) {
      const safeLimit = Math.max(1, Math.min(500, Math.floor(limit)));
      const rows = await db.getAllAsync<EventRow>(
        `SELECT event_id, event_type, aggregate_id, occurred_at, payload_json,
                sync_status, server_sequence
         FROM domain_events
         WHERE sync_status = 'pending'
         ORDER BY occurred_at, event_id
         LIMIT ?`,
        safeLimit,
      );
      return rows.map(
        (row): SyncEventRecord => ({
          eventId: row.event_id,
          eventType: row.event_type,
          aggregateId: row.aggregate_id,
          occurredAt: row.occurred_at,
          payload: parsePayload(row.payload_json),
          syncStatus: row.sync_status,
          serverSequence: row.server_sequence,
        }),
      );
    },

    markSyncEventsSynced(eventIds, serverSequence) {
      return enqueue(async () => {
        if (eventIds.length === 0) return;
        const placeholders = eventIds.map(() => '?').join(', ');
        await db.runAsync(
          `UPDATE domain_events
           SET sync_status = 'synced', server_sequence = ?
           WHERE event_id IN (${placeholders})`,
          serverSequence,
          ...eventIds,
        );
      });
    },

    applyRemoteEvents(events) {
      return enqueue(async () => {
        await db.withTransactionAsync(async () => {
          for (const event of events) {
            if (event.eventType === 'course.saved') {
              await writeCourseProjection(
                db,
                event.payload as unknown as MedicationCourse,
              );
            } else if (event.eventType === 'course.deleted') {
              await db.runAsync(
                'DELETE FROM courses WHERE id = ?',
                event.aggregateId,
              );
            }
            await insertDomainEvent(db, {
              ...event,
              syncStatus: 'synced',
            });
          }
        });
      });
    },

    async getSyncCursor() {
      const row = await db.getFirstAsync<{ value: string }>(
        `SELECT value FROM sync_state WHERE key = 'server_cursor'`,
      );
      return row ? Number(row.value) : 0;
    },

    setSyncCursor(cursor) {
      return enqueue(async () => {
        await db.runAsync(
          `INSERT INTO sync_state (key, value) VALUES ('server_cursor', ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
          String(cursor),
        );
      });
    },
  };
}
