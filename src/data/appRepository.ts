import type { MedicationCourse, NewMedicationCourseInput } from '../domain/medicationCourse';
import type { MedicationEvent } from '../domain/medicationDay';

export interface SyncEventRecord {
  eventId: string;
  eventType: string;
  aggregateId: string;
  occurredAt: string;
  payload: Record<string, unknown>;
  syncStatus: 'pending' | 'synced';
  serverSequence: number | null;
}

export interface RemoteSyncEvent {
  eventId: string;
  eventType: string;
  aggregateId: string;
  occurredAt: string;
  payload: Record<string, unknown>;
  serverSequence: number;
}

export interface AppRepository {
  createCourse(input: NewMedicationCourseInput): Promise<MedicationCourse>;
  /**
   * `opened` is the course as the form showed it. An intake may have lowered the stock since, on the widget for
   * example: a quantity the person has not touched stays as it is stored.
   */
  updateCourse(
    courseId: string,
    input: NewMedicationCourseInput,
    opened?: Pick<MedicationCourse, 'stockQuantity'>,
  ): Promise<MedicationCourse>;
  saveCourse(course: MedicationCourse): Promise<void>;
  setCoursePaused(courseId: string, isPaused: boolean): Promise<void>;
  deleteCourse(courseId: string): Promise<void>;
  listCourses(): Promise<MedicationCourse[]>;
  loadMedicationEvents(): Promise<MedicationEvent[]>;
  /**
   * Everything reminders are built from, read between writes. A plain read can land inside a write that
   * rewrites a course, see it without its times and cost the person the reminder.
   */
  loadReminderState(): Promise<{
    courses: MedicationCourse[];
    events: MedicationEvent[];
    repeatMinutes: string | null;
  }>;
  /**
   * Records an intake action. A taken dose lowers the stock by the dose amount, as far as there is any; undo
   * returns exactly what was taken off.
   */
  appendMedicationEvent(event: MedicationEvent): Promise<void>;
  getSetting(key: string): Promise<string | null>;
  setSetting(key: string, value: string): Promise<void>;
  listPendingSyncEvents(limit?: number): Promise<SyncEventRecord[]>;
  markSyncEventsSynced(eventIds: string[], serverSequence: number): Promise<void>;
  applyRemoteEvents(events: RemoteSyncEvent[]): Promise<void>;
  getSyncCursor(): Promise<number>;
  setSyncCursor(cursor: number): Promise<void>;
}
