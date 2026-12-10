import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import { proxyMatcher } from './http/proxies.ts';

const EnvSchema = z.object({
  HELM_PUBLIC_URL: z.url({ protocol: /^https?$/ }),
  HELM_PORT: z.coerce.number().int().min(1).max(65535).default(3100),
  HELM_HOST: z.string().default('0.0.0.0'),
  HELM_DATA_DIR: z.string().default('/data'),
  HELM_COOKIE_PATH: z.string().startsWith('/').optional(),
  HELM_SECRET: z.string().min(32).optional(),
  HELM_MAX_UPLOAD_MB: z.coerce.number().positive().default(50),
  HELM_SESSION_DAYS: z.coerce.number().int().positive().default(30),
  HELM_TOKEN_RATE_LIMIT: z.coerce.number().int().positive().default(600),
  HELM_TRUST_PROXY: z.string().default('127.0.0.1,::1'),
  HELM_LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  HELM_LOG_PRETTY: z.stringbool().default(false),
});

export type Config = ReturnType<typeof loadConfig>;

/** Normalizes "/helm/" or "/" into "/helm" or "" (empty = mounted at root). */
export function normalizeBasePath(pathname: string): string {
  const trimmed = pathname.replace(/\/+$/, '');
  return trimmed === '' ? '' : trimmed;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid Helm configuration:\n${issues.join('\n')}`);
  }
  const e = parsed.data;

  const publicUrl = new URL(e.HELM_PUBLIC_URL);
  const basePath = normalizeBasePath(publicUrl.pathname);
  const dataDir = resolve(e.HELM_DATA_DIR);
  mkdirSync(dataDir, { recursive: true });

  return {
    publicUrl,
    /** Origin used for CSRF checks and WebAuthn, e.g. https://admin.colbybrown.net */
    origin: publicUrl.origin,
    /** WebAuthn relying-party ID: the hostname. */
    rpId: publicUrl.hostname,
    /** "" when mounted at root, otherwise e.g. "/helm". Never has a trailing slash. */
    basePath,
    cookiePath: e.HELM_COOKIE_PATH ?? (basePath || '/'),
    secureCookies: publicUrl.protocol === 'https:',
    port: e.HELM_PORT,
    host: e.HELM_HOST,
    dataDir,
    dbPath: join(dataDir, 'helm.db'),
    attachmentsDir: join(dataDir, 'attachments'),
    backupsDir: join(dataDir, 'backups'),
    secret: e.HELM_SECRET ?? loadOrCreateSecret(dataDir),
    maxUploadBytes: Math.floor(e.HELM_MAX_UPLOAD_MB * 1024 * 1024),
    sessionDays: e.HELM_SESSION_DAYS,
    tokenRateLimitPerMin: e.HELM_TOKEN_RATE_LIMIT,
    trustedProxies: proxyMatcher(
      e.HELM_TRUST_PROXY.split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    ),
    logLevel: e.HELM_LOG_LEVEL,
    logPretty: e.HELM_LOG_PRETTY,
  };
}

/** A per-install secret used for HMAC signing and encrypting TOTP secrets at rest. */
function loadOrCreateSecret(dataDir: string): string {
  const file = join(dataDir, 'secret');
  if (existsSync(file)) return readFileSync(file, 'utf8').trim();
  const secret = randomBytes(32).toString('base64url');
  writeFileSync(file, secret + '\n', { mode: 0o600 });
  return secret;
}
