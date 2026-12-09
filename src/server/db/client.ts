import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import * as schema from './schema.ts';

export type Sqlite = Database.Database;
export type Db = ReturnType<typeof createDb>['db'];

/**
 * Opens the SQLite database with pragmas tuned for a single-process web app:
 * WAL for concurrent reads during writes, NORMAL sync (durable at checkpoint,
 * safe with WAL), and foreign keys on.
 */
export function createDb(path: string) {
  const sqlite = new Database(path);
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('synchronous = NORMAL');
  sqlite.pragma('foreign_keys = ON');
  sqlite.pragma('busy_timeout = 5000');
  sqlite.pragma('cache_size = -20000'); // ~20 MB
  sqlite.pragma('temp_store = MEMORY');

  const db = drizzle({ client: sqlite, schema });
  return { sqlite, db };
}
