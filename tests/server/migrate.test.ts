import { cpSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { createDb } from '../../src/server/db/client.ts';
import { MIGRATIONS_DIR, runMigrations } from '../../src/server/db/migrate.ts';
import { silentLog, tempDir, testConfig } from '../helpers.ts';

describe('runMigrations', () => {
  it('creates the schema on a fresh database without a snapshot', () => {
    const config = testConfig();
    const { db, sqlite } = createDb(config.dbPath);
    runMigrations({ db, sqlite, backupsDir: config.backupsDir, log: silentLog });

    const tables = sqlite
      .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
      .all()
      .map((r) => (r as { name: string }).name);
    expect(tables).toEqual(
      expect.arrayContaining(['projects', 'epics', 'tickets', 'comments', 'activity', 'sessions']),
    );
    expect(existsSync(config.backupsDir)).toBe(false);
  });

  it('is a no-op when already up to date', () => {
    const config = testConfig();
    const { db, sqlite } = createDb(config.dbPath);
    runMigrations({ db, sqlite, backupsDir: config.backupsDir, log: silentLog });
    expect(() =>
      runMigrations({ db, sqlite, backupsDir: config.backupsDir, log: silentLog }),
    ).not.toThrow();
  });

  it('snapshots an existing database before applying a new migration', () => {
    // Work on a copy of the real migrations so we can append one.
    const migrationsDir = join(tempDir(), 'migrations');
    cpSync(MIGRATIONS_DIR, migrationsDir, { recursive: true });

    const config = testConfig();
    const { db, sqlite } = createDb(config.dbPath);
    const run = () =>
      runMigrations({ db, sqlite, backupsDir: config.backupsDir, log: silentLog, migrationsDir });
    run();
    sqlite.prepare("INSERT INTO recovery_codes (id, code_hash) VALUES ('r1', 'x')").run();

    // Simulate an upgrade that ships a new migration.
    const journalPath = join(migrationsDir, 'meta/_journal.json');
    const journal = JSON.parse(readFileSync(journalPath, 'utf8'));
    journal.entries.push({
      idx: 1,
      version: '6',
      when: Date.now(),
      tag: '0001_test',
      breakpoints: true,
    });
    writeFileSync(journalPath, JSON.stringify(journal));
    writeFileSync(join(migrationsDir, '0001_test.sql'), 'CREATE TABLE upgrade_probe (id text);');

    run();

    const snapshots = readdirSync(config.backupsDir).filter((f) => f.startsWith('pre-migrate-'));
    expect(snapshots).toHaveLength(1);
    expect(
      sqlite.prepare("SELECT name FROM sqlite_master WHERE name='upgrade_probe'").get(),
    ).toBeTruthy();

    // The snapshot holds the pre-upgrade data and schema.
    const snap = new Database(join(config.backupsDir, snapshots[0]!), { readonly: true });
    expect(snap.prepare('SELECT count(*) AS n FROM recovery_codes').get()).toEqual({ n: 1 });
    expect(
      snap.prepare("SELECT name FROM sqlite_master WHERE name='upgrade_probe'").get(),
    ).toBeUndefined();
    snap.close();
  });

  it('enforces foreign keys', () => {
    const config = testConfig();
    const { db, sqlite } = createDb(config.dbPath);
    runMigrations({ db, sqlite, backupsDir: config.backupsDir, log: silentLog });
    expect(() =>
      sqlite
        .prepare(
          `INSERT INTO epics (id, project_id, title, color, sort_key, created_at, updated_at)
           VALUES ('e1', 'missing', 't', 'blue', 'a0', 0, 0)`,
        )
        .run(),
    ).toThrow(/FOREIGN KEY/);
  });
  it('upgrades a v1.0 database to Docs without losing ticket attachments', () => {
    const migrationsDir = join(tempDir(), 'migrations');
    cpSync(MIGRATIONS_DIR, migrationsDir, { recursive: true });
    const journalPath = join(migrationsDir, 'meta/_journal.json');
    const full = readFileSync(journalPath, 'utf8');
    const journal = JSON.parse(full);
    journal.entries = journal.entries.filter((e: { tag: string }) => e.tag !== '0002_docs');
    writeFileSync(journalPath, JSON.stringify(journal));

    const config = testConfig();
    const { db, sqlite } = createDb(config.dbPath);
    const run = () =>
      runMigrations({ db, sqlite, backupsDir: config.backupsDir, log: silentLog, migrationsDir });
    run(); // v1.0 schema
    sqlite.exec(`
      INSERT INTO projects (id, key, name, color, sort_key, created_at, updated_at)
        VALUES ('p1', 'WEB', 'Website', 'blue', 'a0', 1, 1);
      INSERT INTO tickets (id, project_id, number, key, title, sort_key, created_at, updated_at, created_by)
        VALUES ('t1', 'p1', 1, 'WEB-1', 'Ticket', 'a0', 1, 1, 'owner');
      INSERT INTO attachments (id, ticket_id, filename, mime, size, sha256, storage_path, created_at, created_by)
        VALUES ('a1', 't1', 'shot.png', 'image/png', 3, 'x', 'aa/bb/a1', 1, 'owner');
    `);

    writeFileSync(journalPath, full);
    run();
    expect(sqlite.prepare('SELECT id, ticket_id, document_id FROM attachments').all()).toEqual([
      { id: 'a1', ticket_id: 't1', document_id: null },
    ]);
    expect(sqlite.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    // The ticket cascade still reaches its attachments after the table rebuild.
    sqlite.prepare("DELETE FROM tickets WHERE id = 't1'").run();
    expect(sqlite.prepare('SELECT count(*) AS n FROM attachments').get()).toEqual({ n: 0 });
  });
});
