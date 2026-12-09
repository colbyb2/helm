import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig } from './config.ts';
import { createDb } from './db/client.ts';

/**
 * Admin CLI, run on the server:
 *   docker compose exec helm helm <command>
 * More commands (setup, reset-auth, tokens) arrive with the auth phase.
 */
const commands: Record<string, { help: string; run: () => void | Promise<void> }> = {
  healthcheck: {
    help: 'Exit 0 if the local server answers its health endpoint (used by Docker)',
    async run() {
      const config = loadConfig();
      const res = await fetch(`http://127.0.0.1:${config.port}${config.basePath}/healthz`, {
        signal: AbortSignal.timeout(3000),
      });
      if (!res.ok) throw new Error(`health endpoint returned ${res.status}`);
    },
  },
  backup: {
    help: 'Write a consistent snapshot of the database to <data>/backups/',
    run() {
      const config = loadConfig();
      const { sqlite } = createDb(config.dbPath);
      mkdirSync(config.backupsDir, { recursive: true });
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const file = join(config.backupsDir, `helm-${stamp}.db`);
      sqlite.prepare('VACUUM INTO ?').run(file);
      sqlite.close();
      console.log(`Backup written to ${file}`);
    },
  },
};

const [name] = process.argv.slice(2);
const command = name ? commands[name] : undefined;
if (!command) {
  console.log('Usage: helm <command>\n\nCommands:');
  for (const [n, c] of Object.entries(commands)) console.log(`  ${n.padEnd(12)} ${c.help}`);
  process.exit(name ? 1 : 0);
}
try {
  await command.run();
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}
