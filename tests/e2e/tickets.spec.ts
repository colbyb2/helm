import { expect, test, type Page } from '@playwright/test';
import { shot, signInFresh } from './helpers.ts';

const mod = process.platform === 'darwin' ? 'Meta' : 'Control';

const column = (page: Page, name: string) => page.getByRole('region', { name });
const card = (page: Page, key: string) => page.locator(`article[data-ticket="${key}"]`);
const peek = (page: Page) => page.getByRole('complementary', { name: /^Ticket / });

test.describe.configure({ mode: 'serial' });

test('projects, quick create, board, peek, palette, list and bulk edits', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signInFresh(page);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));

  // Welcome → first project
  await page.goto('/helm/');
  await expect(page.getByRole('heading', { name: 'Nothing on deck yet' })).toBeVisible();
  await shot(page, 'p3-01-welcome');
  await page.getByRole('main').getByRole('button', { name: 'New project' }).click();
  await page.getByLabel('Name').fill('Website Redesign');
  await expect(page.getByLabel('Key')).toHaveValue('WR');
  await page.getByLabel('Key').fill('WEB');
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page).toHaveURL(/\/helm\/p\/WEB$/);
  await expect(page.getByText('No tickets yet')).toBeVisible();

  // C → type → Enter
  await page.keyboard.press('c');
  await page.getByLabel('Ticket title').fill('Fix the login redirect');
  await page.keyboard.press('Enter');
  await expect(card(page, 'WEB-1')).toBeVisible();
  await expect(column(page, 'Todo')).toContainText('Fix the login redirect');

  // Paste several lines → one ticket each, in order
  await page.keyboard.press('c');
  await page
    .getByLabel('Ticket title')
    .fill('Write the changelog\nRotate the API keys\nUpdate the favicon');
  await page.getByRole('button', { name: 'Create 3 tickets' }).click();
  await expect(card(page, 'WEB-4')).toBeVisible();
  const todo = await column(page, 'Todo').locator('article').allTextContents();
  expect(todo.slice(0, 3).map((t) => t.replace(/WEB-\d/, ''))).toEqual([
    'Write the changelog',
    'Rotate the API keys',
    'Update the favicon',
  ]);
  await shot(page, 'p3-02-board');

  // Open in the peek panel; S then 3 → In Progress
  await card(page, 'WEB-1').click();
  await expect(peek(page)).toBeVisible();
  await expect(page).toHaveURL(/t=WEB-1/);
  await page.keyboard.press('s');
  await expect(page.getByPlaceholder('Change status')).toBeFocused();
  await page.keyboard.press('3');
  await expect(column(page, 'In Progress')).toContainText('Fix the login redirect');
  await expect(peek(page).getByRole('button', { name: /In Progress/ })).toBeVisible();

  // Undo with ⌘Z puts it back
  await page.locator('body').click({ position: { x: 5, y: 600 } });
  await page.keyboard.press(`${mod}+z`);
  await expect(column(page, 'Todo')).toContainText('Fix the login redirect');
  await page.keyboard.press('s');
  await page.keyboard.press('3');
  await expect(column(page, 'In Progress')).toContainText('Fix the login redirect');

  // Description autosaves; comments post with ⌘↵
  await card(page, 'WEB-1').click();
  const description = peek(page).locator('.ProseMirror').first();
  await description.click();
  await page.keyboard.type('Users land on a blank page after signing in.');
  await page.waitForTimeout(1200);
  const comment = peek(page).locator('.ProseMirror').last();
  await comment.click();
  await page.keyboard.type('Reproduced on Safari.');
  await page.keyboard.press(`${mod}+Enter`);
  await expect(peek(page).getByRole('article')).toContainText('Reproduced on Safari.');

  // Attach a file through the picker
  await peek(page)
    .locator('input[type="file"]')
    .setInputFiles({
      name: 'console.log',
      mimeType: 'text/plain',
      buffer: Buffer.from('TypeError: x is undefined'),
    });
  const attachment = peek(page).getByRole('link', { name: /console\.log/ });
  await expect(attachment).toBeVisible();
  const href = await attachment.getAttribute('href');
  const file = await page.request.get(href!);
  expect(await file.text()).toBe('TypeError: x is undefined');
  await shot(page, 'p3-03-peek');

  await page.reload();
  await expect(peek(page)).toContainText('Users land on a blank page after signing in.');
  await peek(page).getByRole('button', { name: 'Show all changes' }).click();
  await expect(peek(page)).toContainText('changed status from Todo to In Progress');

  // Escape closes the panel
  await page.keyboard.press('Escape');
  await expect(peek(page)).toBeHidden();

  // ⌘K finds tickets by text and opens them
  await page.keyboard.press(`${mod}+k`);
  await page.keyboard.type('changelog');
  await expect(page.getByRole('option', { name: /WEB-2 Write the changelog/ })).toBeVisible();
  await shot(page, 'p3-04-palette');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/t=WEB-2/);
  await page.keyboard.press('Escape');

  // Drag WEB-3 onto Done
  const from = await card(page, 'WEB-3').boundingBox();
  const to = await column(page, 'Done').boundingBox();
  await page.mouse.move(from!.x + 40, from!.y + 20);
  await page.mouse.down();
  await page.mouse.move(from!.x + 80, from!.y + 40, { steps: 5 });
  // Near the column's bottom-left edge, far from its centre: anywhere in it counts.
  await page.mouse.move(to!.x + 10, to!.y + to!.height - 15, { steps: 12 });
  await page.mouse.up();
  await expect(column(page, 'Done')).toContainText('Rotate the API keys');
  await page.waitForTimeout(200); // dnd-kit swallows clicks for a moment after a drop

  // List view: select two rows, bulk-set priority
  await page.keyboard.press('v');
  await expect(page).toHaveURL(/view=list/);
  const row = (key: string) => page.locator(`[role="row"][data-ticket="${key}"]`);
  await row('WEB-2').getByRole('button', { name: 'Select WEB-2' }).click();
  await row('WEB-4').getByRole('button', { name: 'Select WEB-4' }).click();
  await expect(page.getByText('2 selected')).toBeVisible();
  await page
    .getByRole('toolbar', { name: 'Selected tickets' })
    .getByRole('button', { name: 'priority' })
    .click();
  await page.getByRole('option', { name: /Urgent/ }).click();
  await expect(row('WEB-2').getByRole('button', { name: 'Priority: Urgent' })).toBeVisible();
  await expect(row('WEB-4').getByRole('button', { name: 'Priority: Urgent' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('toolbar', { name: 'Selected tickets' })).toBeHidden();
  await shot(page, 'p3-05-list');

  // Filters live in the URL
  await page.getByLabel('Filter tickets by text').fill('favicon');
  await expect(page).toHaveURL(/q=favicon/);
  await expect(page.locator('[role="row"]')).toHaveCount(1);
  await page.getByLabel('Filter tickets by text').press('Escape'); // clears and leaves the box
  await expect(page.locator('[role="row"]')).toHaveCount(3); // Done is collapsed

  // Delete with ⌘⌫ and undo from the toast
  await row('WEB-4').hover();
  await page.keyboard.press(`${mod}+Backspace`);
  await expect(row('WEB-4')).toBeHidden();
  await page
    .getByRole('listitem')
    .filter({ hasText: 'Deleted WEB-4' })
    .getByRole('button', { name: 'Undo' })
    .click();
  await expect(row('WEB-4')).toBeVisible();

  // Focus shows the in-progress ticket
  await page.goto('/helm/');
  await expect(page.getByRole('heading', { name: 'In progress' })).toBeVisible();
  await expect(page.getByText('Fix the login redirect')).toBeVisible();
  await shot(page, 'p3-06-focus');

  // The full ticket page
  await page.goto('/helm/t/WEB-1');
  await expect(page.getByLabel('Title')).toHaveValue('Fix the login redirect');
  await shot(page, 'p3-07-ticket-page');

  expect(errors).toEqual([]);
});

test('epics: create, assign, progress', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 860 });
  await signInFresh(page);
  await page.goto('/helm/p/WEB');
  await page.getByRole('button', { name: 'WEB options' }).click({ force: true });
  await page.getByRole('menuitem', { name: 'New epic' }).click();
  await page.getByLabel('Title').fill('Launch');
  await page.getByRole('button', { name: 'Create epic' }).click();
  await expect(page).toHaveURL(/\/p\/WEB\/e\//);
  await expect(page.getByText('No tickets in this epic yet')).toBeVisible();

  // New tickets created here land in the epic
  await page.keyboard.press('c');
  await page.getByLabel('Ticket title').fill('Ship it');
  await page.keyboard.press('Enter');
  await expect(page.getByText('0 of 1 done')).toBeVisible();
  await page
    .locator('[role="row"]', { hasText: 'Ship it' })
    .getByRole('button', { name: /^Status/ })
    .click();
  await page.getByRole('option', { name: /Done/ }).click();
  await expect(page.getByText('1 of 1 done')).toBeVisible();
  await shot(page, 'p3-08-epic');

  // A long description starts folded to one line; the choice is remembered
  const epicId = page.url().split('/e/')[1]!.split('?')[0]!;
  const long = ['Goal: ship the launch.', ...Array.from({ length: 12 }, (_, i) => `- Step ${i}`)];
  await page.request.patch(`/helm/api/epics/${epicId}`, {
    data: { descriptionMd: long.join('\n') },
  });
  await page.reload();
  await expect(page.getByRole('button', { name: 'Goal: ship the launch.' })).toBeVisible();
  await expect(page.getByText('Step 11')).toHaveCount(0);
  await page.getByRole('button', { name: 'Show description' }).click();
  await expect(page.getByText('Step 11')).toBeVisible();
  await page.reload();
  await expect(page.getByText('Step 11')).toBeVisible();
  await page.getByRole('button', { name: 'Hide description' }).click();
  await expect(page.getByText('Step 11')).toHaveCount(0);
  await shot(page, 'p3-08c-epic-folded');

  // Lifecycle: complete → archive → find it on the Overview → restore
  const sidebar = page.getByRole('navigation', { name: 'Projects' });
  await expect(sidebar.getByRole('link', { name: /Launch/ })).toBeVisible();
  await page.getByRole('button', { name: 'Mark epic complete' }).click();
  await expect(page.getByText('This epic is complete.')).toBeVisible();
  await expect(sidebar.getByRole('link', { name: /Launch/ })).toHaveCount(0);

  await page.getByRole('button', { name: 'Epic options: Launch' }).click();
  await page.getByRole('menuitem', { name: 'Archive' }).click();
  await expect(page.getByText('This epic is archived.')).toBeVisible();

  await sidebar.getByRole('link', { name: '1 completed or archived…' }).click();
  await expect(page).toHaveURL(/\/p\/WEB\/overview/);
  const row = page.getByTestId('epic-row').filter({ hasText: 'Launch' });
  await expect(page.getByRole('button', { name: 'Archived · 1' })).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  await shot(page, 'p3-08b-overview');
  await row.getByRole('button', { name: 'Restore' }).click();
  await expect(page.getByText('Active · 1')).toBeVisible();
  await expect(sidebar.getByRole('link', { name: /Launch/ })).toBeVisible();

  // Project archive from the Overview menu, then unarchive from its banner
  await page.getByRole('button', { name: 'Project options' }).click();
  await page.getByRole('menuitem', { name: 'Archive project' }).click();
  await expect(page.getByText('This project is archived.')).toBeVisible();
  await expect(sidebar.getByRole('link', { name: '1 archived project' })).toBeVisible();
  await page.getByRole('main').getByRole('button', { name: 'Unarchive' }).click();
  await expect(page.getByText('This project is archived.')).toHaveCount(0);
});

test('mobile: drawer, board scroll, full-screen peek', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signInFresh(page);
  await page.goto('/helm/p/WEB');
  await expect(card(page, 'WEB-1')).toBeVisible();
  await card(page, 'WEB-1').click();
  await expect(peek(page)).toBeVisible();
  await shot(page, 'p3-09-mobile-peek');
  await peek(page).getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Open navigation' }).click();
  await expect(page.getByRole('link', { name: /Website Redesign/ })).toBeVisible();
  await shot(page, 'p3-10-mobile-drawer');
});
