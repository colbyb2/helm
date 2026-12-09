import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pino } from 'pino';
import { loadConfig } from '../src/server/config.ts';
import { createDb } from '../src/server/db/client.ts';
import { runMigrations } from '../src/server/db/migrate.ts';

export const silentLog = pino({ level: 'silent' });

export function tempDir(prefix = 'helm-test-') {
  return mkdtempSync(join(tmpdir(), prefix));
}

export function testConfig(overrides: Record<string, string> = {}) {
  return loadConfig({
    HELM_PUBLIC_URL: 'https://admin.example.com/helm',
    HELM_DATA_DIR: tempDir(),
    ...overrides,
  });
}

/** A migrated database in a temp directory. */
export function testDb() {
  const config = testConfig();
  const { db, sqlite } = createDb(config.dbPath);
  runMigrations({ db, sqlite, backupsDir: config.backupsDir, log: silentLog });
  return { db, sqlite, config };
}

/** A minimal fake Vite build for serving tests. */
export function fakeDist() {
  const dir = tempDir('helm-dist-');
  mkdirSync(join(dir, 'assets'));
  writeFileSync(
    join(dir, 'index.html'),
    '<!doctype html><html><head><!--helm:head--></head><body></body></html>',
  );
  writeFileSync(join(dir, 'assets', 'app-abc123.js'), 'console.log(1)');
  return dir;
}
