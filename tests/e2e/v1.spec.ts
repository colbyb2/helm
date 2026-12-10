import { expect, test, type Page } from '@playwright/test';
import { shot, signInFresh } from './helpers.ts';

/** Phase 5 polish: editor menus and chips, long lists, PWA, empty states. Runs after tickets.spec. */

const peek = (page: Page) => page.getByRole('complementary', { name: /^Ticket / });

async function api(page: Page, method: 'post' | 'patch', path: string, data: unknown) {
  const res = await page.request[method](`/helm/api${path}`, { data });
  expect(res.ok(), `${method} ${path}`).toBe(true);
  return res.json();
}

test.describe.configure({ mode: 'serial' });

test('editor: "/" blocks, "@" ticket chips, highlighted code', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 860 });
  await signInFresh(page);
  await api(page, 'post', '/projects', { name: 'Editor', key: 'ED' });
  await api(page, 'post', '/projects/ED/tickets', {
    title: 'Login service outage',
    status: 'todo',
  });
  await api(page, 'post', '/projects/ED/tickets', { title: 'Write the postmortem' });

  await page.goto('/helm/p/ED?t=ED-2');
  const description = peek(page).getByRole('textbox', { name: 'Description' });
  await description.click();

  // "/" → Code block, then some TypeScript
  await page.keyboard.type('/code');
  const blocks = page.getByRole('listbox', { name: 'Insert block' });
  await expect(blocks.getByRole('option', { name: /Code block/ })).toBeVisible();
  await shot(page, 'p5-01-slash-menu');
  await page.keyboard.press('Enter');
  await expect(blocks).toBeHidden();
  await page.keyboard.type('const answer: number = 42;');
  await expect(description.locator('pre .hljs-keyword').first()).toBeVisible();
  // Leave the code block, then reference a ticket with "@"
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Caused by @outage');
  const tickets = page.getByRole('listbox', { name: 'Link a ticket or doc' });
  await expect(tickets.getByRole('option', { name: /ED-1/ })).toBeVisible();
  await shot(page, 'p5-02-mention');
  await page.keyboard.press('Enter');
  await expect(description.locator('[data-ticket-ref="ED-1"]')).toBeVisible();
  await page.waitForTimeout(1200); // autosave

  // Stored as plain Markdown that agents can read
  const saved = await (await page.request.get('/helm/api/tickets/ED-2')).json();
  expect(saved.descriptionMd).toContain('Caused by ED-1');
  expect(saved.descriptionMd).toContain('```');

  // Chips in read-only text open the ticket
  await page.keyboard.press('Escape');
  await page.goto('/helm/p/ED?t=ED-2');
  await peek(page).getByRole('textbox', { name: 'Comment' }).click();
  await page.keyboard.type('Duplicate of ED-1, closing.');
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Enter' : 'Control+Enter');
  const chip = peek(page).getByRole('article').locator('[data-ticket-ref="ED-1"]');
  await expect(chip).toBeVisible();
  await shot(page, 'p5-03-chips');
  await chip.click();
  await expect(page).toHaveURL(/t=ED-1/);
});

test('long lists stay fast: only visible rows render', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 860 });
  await signInFresh(page);
  await api(page, 'post', '/projects', { name: 'Big', key: 'BIG' });
  for (let i = 0; i < 8; i++)
    await Promise.all(
      Array.from({ length: 50 }, (_, j) =>
        api(page, 'post', '/projects/BIG/tickets', {
          title: `Imported ticket ${i * 50 + j + 1}`,
          status: 'todo',
        }),
      ),
    );

  await page.goto('/helm/p/BIG?view=list');
  await expect(page.getByRole('row').first()).toBeVisible();
  const rendered = await page.getByRole('row').count();
  expect(rendered).toBeGreaterThan(10);
  expect(rendered).toBeLessThan(100); // 400 tickets, a screenful rendered

  // J walks past the rendered rows; the list follows.
  await page.getByRole('row').first().hover();
  for (let i = 0; i < 60; i++) await page.keyboard.press('j');
  await expect(page.locator('[role="row"].bg-deck\\/70')).toBeInViewport();
});

test('installable: manifest, icons, theme color', async ({ page }) => {
  await signInFresh(page);
  await page.goto('/helm/');
  const href = await page.locator('link[rel="manifest"]').getAttribute('href');
  const manifest = await (await page.request.get(new URL(href!, page.url()).href)).json();
  expect(manifest).toMatchObject({ start_url: '/helm/', scope: '/helm/', display: 'standalone' });
  for (const icon of manifest.icons as { src: string }[]) {
    const res = await page.request.get(icon.src);
    expect(res.headers()['content-type']).toBe('image/png');
  }
  expect((await page.request.get('/helm/icons/apple-touch-icon.png')).ok()).toBe(true);
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#161b22');
});

test('mobile and empty-state review', async ({ page }) => {
  await signInFresh(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/helm/');
  await expect(page.getByRole('main')).toBeVisible();
  await shot(page, 'p5-04-mobile-focus');
  await page.goto('/helm/p/ED');
  await expect(page.locator('article[data-ticket="ED-1"]')).toBeVisible();
  await shot(page, 'p5-05-mobile-board');
  await page.goto('/helm/p/ED?t=ED-2');
  await expect(peek(page)).toContainText('Write the postmortem');
  await shot(page, 'p5-06-mobile-ticket');

  await page.setViewportSize({ width: 1280, height: 860 });
  await api(page, 'post', '/projects', { name: 'Fresh', key: 'NEW' });
  await page.goto('/helm/p/NEW');
  await expect(page.getByText('No tickets yet')).toBeVisible();
  await shot(page, 'p5-07-empty-project');
  await page.goto('/helm/p/ED?view=list&q=zzzz');
  await expect(page.getByText('No tickets match these filters.')).toBeVisible();
  await page.goto('/helm/activity');
  await shot(page, 'p5-08-activity');
});
