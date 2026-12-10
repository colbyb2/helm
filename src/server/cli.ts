import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { createAuthService } from './auth/service.ts';
import { setupUrl } from './auth/setup-token.ts';
import { loadConfig } from './config.ts';
import { Ctx, listTokens, revokeToken } from './core/index.ts';
import { createDb } from './db/client.ts';
import { runMigrations } from './db/migrate.ts';
import { createLogger } from './logger.ts';

/**
 * Admin CLI, run on the server:
 *   docker compose exec helm helm <command>
 */
function open() {
  const config = loadConfig();
  const { db, sqlite } = createDb(config.dbPath);
  runMigrations({
    db,
    sqlite,
    backupsDir: config.backupsDir,
    log: createLogger({ level: 'warn', pretty: false }),
  });
  return { config, db, sqlite, auth: createAuthService({ db, sqlite, config }) };
}

const args = process.argv.slice(3);

const commands: Record<string, { help: string; run: () => void | Promise<void> }> = {
  setup: {
    help: 'Print a fresh one-time setup link (first run only)',
    run() {
      const { config, auth, sqlite } = open();
      if (auth.isSetUp()) {
        console.log('Helm is already set up. To start over, run: helm reset-auth --yes');
      } else {
        const url = setupUrl(config.publicUrl, config.basePath, auth.setupTokens.issue());
        console.log(`Open this link within 1 hour to set up Helm:\n\n  ${url}\n`);
      }
      sqlite.close();
    },
  },
  'reset-auth': {
    help: 'Remove the password, authenticator, passkeys and sessions (keeps all data). Needs --yes',
    run() {
      if (!args.includes('--yes')) {
        console.log(
          'This signs out every device and removes your password, authenticator and passkeys.\n' +
            'Your projects and tickets are kept. Re-run with --yes to continue.',
        );
        process.exitCode = 1;
        return;
      }
      const { config, auth, sqlite } = open();
      auth.resetAuth();
      const url = setupUrl(config.publicUrl, config.basePath, auth.setupTokens.issue());
      console.log(`Sign-in methods removed. Set up again within 1 hour:\n\n  ${url}\n`);
      sqlite.close();
    },
  },
  tokens: {
    help: 'List API tokens, or revoke one: helm tokens revoke <id or prefix>',
    run() {
      const { db, sqlite } = open();
      const ctx = Ctx.owner({ db, sqlite });
      const tokens = listTokens(ctx);
      if (args[0] === 'revoke') {
        const ref = args[1] ?? '';
        const match = tokens.filter((t) => ref && (t.id === ref || t.prefix.startsWith(ref)));
        if (match.length !== 1) {
          console.log(match.length ? 'That matches several tokens; use the id.' : 'No such token.');
          process.exitCode = 1;
        } else {
          revokeToken(ctx, match[0]!.id);
          console.log(`Revoked "${match[0]!.name}".`);
        }
      } else {
        const date = (ms: number | null) => (ms ? new Date(ms).toISOString().slice(0, 16) : '—');
        for (const t of tokens)
          console.log(
            [
              t.id,
              t.prefix.padEnd(12),
              t.name.padEnd(24),
              t.scope.padEnd(17),
              'last used ' + date(t.lastUsedAt),
              t.revokedAt ? 'REVOKED' : '',
            ].join('  '),
          );
        if (!tokens.length) console.log('No API tokens. Create one in Settings → API tokens.');
      }
      sqlite.close();
    },
  },
  backup: {
    help: 'Write a consistent snapshot of the database to <data>/backups/ (--keep N prunes older ones)',
    run() {
      const keepArg = process.argv.indexOf('--keep');
      const keep = keepArg === -1 ? undefined : Number(process.argv[keepArg + 1]);
      if (keep !== undefined && (!Number.isInteger(keep) || keep < 1)) {
        throw new Error('--keep needs a whole number of snapshots to keep, e.g. --keep 14');
      }
      const config = loadConfig();
      const { sqlite } = createDb(config.dbPath);
      mkdirSync(config.backupsDir, { recursive: true });
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const file = join(config.backupsDir, `helm-${stamp}.db`);
      sqlite.prepare('VACUUM INTO ?').run(file);
      sqlite.close();
      console.log(`Backup written to ${file}`);
      if (keep !== undefined) {
        // Timestamped names sort chronologically.
        const old = readdirSync(config.backupsDir)
          .filter((f) => /^helm-.+\.db$/.test(f))
          .sort()
          .slice(0, -keep);
        for (const f of old) rmSync(join(config.backupsDir, f));
        if (old.length) console.log(`Removed ${old.length} older snapshot(s)`);
      }
    },
  },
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
};

const name = process.argv[2];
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
