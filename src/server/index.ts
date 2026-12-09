import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { serve } from '@hono/node-server';
import { loadConfig } from './config.ts';
import { createDb } from './db/client.ts';
import { runMigrations } from './db/migrate.ts';
import { setupUrl } from './auth/setup-token.ts';
import { createApp } from './http/app.ts';
import { startJobs } from './jobs.ts';
import { createLogger } from './logger.ts';

const ROOT = join(import.meta.dirname, '../..');
const { version } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
  version: string;
};

function main() {
  const config = loadConfig();
  const log = createLogger({ level: config.logLevel, pretty: config.logPretty });

  const { db, sqlite } = createDb(config.dbPath);
  runMigrations({ db, sqlite, backupsDir: config.backupsDir, log });

  const app = createApp({ config, db, sqlite, log, version, distDir: join(ROOT, 'dist/web') });
  const stopJobs = startJobs({
    db,
    sqlite,
    attachmentsDir: config.attachmentsDir,
    auth: app.auth,
    limiter: app.kit.limiter,
    log,
  });

  if (!app.auth.isSetUp()) {
    const url = setupUrl(config.publicUrl, config.basePath, app.auth.setupTokens.issue());
    log.warn(
      { setupUrl: url },
      'Helm is not set up yet. Open the setup link within 1 hour (run `helm setup` for a new one)',
    );
  }

  const server = serve({ fetch: app.fetch, port: config.port, hostname: config.host }, (info) => {
    log.info(
      { port: info.port, url: `${config.publicUrl.origin}${config.basePath}/`, version },
      'helm is running',
    );
  });

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    log.info({ signal }, 'shutting down');
    stopJobs();
    const force = setTimeout(() => {
      log.warn('forcing shutdown after timeout');
      sqlite.close();
      process.exit(1);
    }, 5000);
    force.unref();
    server.close(() => {
      sqlite.close();
      process.exit(0);
    });
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

try {
  main();
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}
