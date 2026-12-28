import { DatabaseSync } from 'node:sqlite';
import type { SQLiteDatabase } from 'expo-sqlite';

/** Runs the app's real SQL in tests: the subset of the expo-sqlite API used by the app over node:sqlite. */
export function openNodeSqlite(database = new DatabaseSync(':memory:')): SQLiteDatabase {
  const bind = (values: unknown[]) => values as Array<string | number | bigint | null | Uint8Array>;
  const adapter = {
    async execAsync(source: string) {
      database.exec(source);
    },
    async runAsync(source: string, ...params: unknown[]) {
      const result = database.prepare(source).run(...bind(params));
      return { changes: Number(result.changes), lastInsertRowId: Number(result.lastInsertRowid) };
    },
    async getFirstAsync(source: string, ...params: unknown[]) {
      return database.prepare(source).get(...bind(params)) ?? null;
    },
    async getAllAsync(source: string, ...params: unknown[]) {
      return database.prepare(source).all(...bind(params));
    },
    async withTransactionAsync(task: () => Promise<void>) {
      database.exec('BEGIN');
      try {
        await task();
        database.exec('COMMIT');
      } catch (error) {
        database.exec('ROLLBACK');
        throw error;
      }
    },
  };
  return adapter as unknown as SQLiteDatabase;
}
