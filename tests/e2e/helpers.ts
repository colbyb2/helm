import { execFileSync } from 'node:child_process';
import type { Page } from '@playwright/test';
import { generateTotp } from '../../src/server/auth/totp.ts';
import { E2E_ENV } from '../../playwright.config.ts';

export const SHOTS = process.env.HELM_E2E_SHOTS; // optional dir for review screenshots

export function cli(...args: string[]): string {
  return execFileSync('node', ['src/server/cli.ts', ...args], {
    env: { ...process.env, ...E2E_ENV },
    encoding: 'utf8',
  });
}

/** Ask the CLI for a setup link, exactly as an operator would. */
export function setupLink(): string {
  return cli('setup').match(/https?:\/\/\S+/)![0];
}

/**
 * A signed-in owner, whatever state earlier specs left behind: reset the
 * credentials with the CLI, then complete setup through the API.
 */
export async function signInFresh(page: Page) {
  cli('reset-auth', '--yes');
  const token = new URL(setupLink()).hash.replace('#t=', '');
  const begin = await page.request.post('/helm/auth/setup/begin', { data: { token } });
  const { totpSecret } = (await begin.json()) as { totpSecret: string };
  const done = await page.request.post('/helm/auth/setup/complete', {
    data: {
      token,
      password: 'a long and memorable passphrase',
      totpSecret,
      totpCode: generateTotp(totpSecret),
    },
  });
  if (!done.ok()) throw new Error(`setup failed: ${done.status()} ${await done.text()}`);
}

export async function shot(page: Page, name: string) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
}
