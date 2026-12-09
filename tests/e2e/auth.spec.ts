import { execFileSync } from 'node:child_process';
import { expect, test, type Page } from '@playwright/test';
import { generateTotp } from '../../src/server/auth/totp.ts';
import { E2E_ENV } from '../../playwright.config.ts';

const PASSWORD = 'a long and memorable passphrase';
const SHOTS = process.env.HELM_E2E_SHOTS; // optional dir for review screenshots

/** Ask the CLI for a setup link, exactly as an operator would. */
function setupLink(): string {
  const out = execFileSync('node', ['src/server/cli.ts', 'setup'], {
    env: { ...process.env, ...E2E_ENV },
    encoding: 'utf8',
  });
  return out.match(/https?:\/\/\S+/)![0];
}

/** A virtual platform authenticator (like Touch ID) that auto-approves. */
async function addVirtualAuthenticator(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
}

async function shot(page: Page, name: string) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

async function signOut(page: Page) {
  await page.goto('/helm/settings');
  await page.getByRole('button', { name: 'Sign out' }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/helm\/login/);
}

test('first-run setup, passkey and password sign-in, recovery code', async ({ page }) => {
  // Unconfigured Helm routes everything to setup, which needs the link.
  await page.goto('/helm/');
  await expect(page).toHaveURL(/\/helm\/setup$/);
  await expect(page.getByRole('heading', { name: 'This setup link doesn’t work' })).toBeVisible();

  // Step 1: password
  await page.goto(setupLink());
  await expect(page.getByRole('heading', { name: 'Set your password' })).toBeVisible();
  // Attach after the first load of the origin, so it binds to the right renderer.
  await addVirtualAuthenticator(page);
  await shot(page, '1-setup-password');
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByLabel('Confirm password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Continue' }).click();

  // Step 2: authenticator — read the manual-entry key like a user would.
  await expect(page.getByRole('heading', { name: 'Add an authenticator' })).toBeVisible();
  await shot(page, '2-setup-authenticator');
  const key = (await page.locator('p.select-all').innerText()).replace(/\s/g, '');
  await page.keyboard.type(generateTotp(key));

  // Step 3: recovery codes
  await expect(page.getByRole('heading', { name: 'Save your recovery codes' })).toBeVisible();
  const codes = (await page.locator('ol li').allInnerTexts()).map((c) => c.trim());
  expect(codes).toHaveLength(10);
  await shot(page, '3-setup-recovery');
  await page.getByLabel('I’ve saved these codes').check();
  await page.getByRole('button', { name: 'Continue' }).click();

  // Step 4: passkey
  await expect(page.getByRole('heading', { name: 'Add a passkey' })).toBeVisible();
  await page.getByRole('button', { name: 'Add a passkey for this device' }).click();
  await expect(page.getByRole('heading', { name: 'Nothing on deck yet' })).toBeVisible();
  await shot(page, '4-focus');

  // Settings shows the passkey and this session.
  await page.goto('/helm/settings');
  await expect(page.getByText('This device')).toBeVisible();
  await expect(page.getByText(/Added .*not used yet/)).toBeVisible();
  await shot(page, '5-settings');

  // Passkey sign-in
  await signOut(page);
  await shot(page, '6-login');
  await page.getByRole('button', { name: 'Sign in with passkey' }).click();
  await expect(page.getByRole('heading', { name: 'Nothing on deck yet' })).toBeVisible();

  // Password + recovery code sign-in (the authenticator's time step is used up).
  await signOut(page);
  await page.getByRole('button', { name: 'Use password and code instead' }).click();
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Use a recovery code' }).click();
  await page.getByLabel('Recovery code').fill(codes[0]!);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByText('You signed in with a recovery code. 9 left.')).toBeVisible();

  // A used recovery code is rejected.
  await signOut(page);
  await page.getByRole('button', { name: 'Use password and code instead' }).click();
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Use a recovery code' }).click();
  await page.getByLabel('Recovery code').fill(codes[0]!);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText('Incorrect password or code.');
});

test('signed-out visitors are sent to login with a return path', async ({ page }) => {
  await page.goto('/helm/activity');
  await expect(page).toHaveURL(/\/helm\/login\?next=%2Fhelm%2Factivity/);
});
