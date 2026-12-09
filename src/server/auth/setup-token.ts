import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomToken, safeEqual, sha256 } from '../lib/crypto.ts';

const TTL_MS = 60 * 60_000;

/**
 * The one-time first-run setup token. It lives in a file (only its hash) so
 * that both the server and the `helm setup` CLI can issue one.
 */
export function createSetupTokens(dataDir: string) {
  const file = join(dataDir, 'setup-token.json');

  return {
    /** Issues a fresh token, replacing any previous one. Returns the raw token. */
    issue(): string {
      const token = randomToken(24);
      writeFileSync(file, JSON.stringify({ hash: sha256(token), expiresAt: Date.now() + TTL_MS }), {
        mode: 0o600,
      });
      return token;
    },

    verify(token: string): boolean {
      if (!existsSync(file)) return false;
      try {
        const { hash, expiresAt } = JSON.parse(readFileSync(file, 'utf8')) as {
          hash: string;
          expiresAt: number;
        };
        return expiresAt > Date.now() && safeEqual(hash, sha256(token));
      } catch {
        return false;
      }
    },

    clear() {
      rmSync(file, { force: true });
    },
  };
}

/** The URL printed to the logs/CLI. The token is in the fragment so proxies never log it. */
export const setupUrl = (publicUrl: URL, basePath: string, token: string) =>
  `${publicUrl.origin}${basePath}/setup#t=${token}`;
