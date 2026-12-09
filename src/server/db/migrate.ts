import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import type { Logger } from '../logger.ts';
import type { Db, Sqlite } from './client.ts';

export const MIGRATIONS_DIR = join(import.meta.dirname, 'migrations');

/**
 * Applies pending migrations. If the database already holds data and
 * migrations are pending, a snapshot is written first so a bad upgrade
 * can always be rolled back by swapping the file.
 */
export function runMigrations(opts: {
  db: Db;
  sqlite: Sqlite;
  backupsDir: string;
  log: Logger;
  migrationsDir?: string;
}) {
  const { db, sqlite, backupsDir, log, migrationsDir = MIGRATIONS_DIR } = opts;

  const journal = JSON.parse(readFileSync(join(migrationsDir, 'meta/_journal.json'), 'utf8')) as {
    entries: unknown[];
  };
  const available = journal.entries.length;
  const applied = countApplied(sqlite);
  const pending = available - applied;

  if (pending <= 0) {
    log.debug({ applied }, 'database schema up to date');
    return;
  }

  if (applied > 0) {
    mkdirSync(backupsDir, { recursive: true });
    const snapshot = join(backupsDir, `pre-migrate-${Date.now()}.db`);
    sqlite.prepare('VACUUM INTO ?').run(snapshot);
    log.info({ snapshot }, 'wrote pre-migration snapshot');
  }

  migrate(db, { migrationsFolder: migrationsDir });
  log.info({ applied: pending, total: available }, 'applied database migrations');
}

function countApplied(sqlite: Sqlite): number {
  const table = sqlite
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = '__drizzle_migrations'",
    )
    .get();
  if (!table) return 0;
  const row = sqlite.prepare('SELECT count(*) AS n FROM __drizzle_migrations').get() as {
    n: number;
  };
  return row.n;
}
