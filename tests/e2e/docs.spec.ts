import { expect, test, type Page } from '@playwright/test';
import { shot, signInFresh } from './helpers.ts';

/**
 * Project Docs: writing, autosave and conflicts, uploads, linking from
 * tickets, search. Deletes its project at the end, because tickets.spec
 * (which runs later) expects an empty install.
 */

test.describe.configure({ mode: 'serial' });
test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 860 });
  await signInFresh(page);
});

const PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/MediaBox[0 0 200 200]/Parent 2 0 R>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n',
);

async function api(page: Page, method: 'get' | 'post' | 'patch', path: string, data?: unknown) {
  const res = await page.request[method](`/helm/api${path}`, data ? { data } : undefined);
  expect(res.ok(), `${method} ${path}`).toBe(true);
  return res.json();
}

const editor = (page: Page) => page.getByRole('textbox', { name: 'Doc' });

test('write a doc: autosave, ticket mentions, and conflicts with other edits', async ({ page }) => {
  await api(page, 'post', '/projects', { name: 'Docs demo', key: 'DOX' });
  await api(page, 'post', '/projects/DOX/tickets', { title: 'Pricing page' });

  await page.goto('/helm/p/DOX/docs');
  await expect(page.getByText('No docs yet')).toBeVisible();
  await shot(page, 'd-01-empty');
  await page.getByRole('button', { name: 'New doc' }).first().click();
  await expect(page).toHaveURL(/\/helm\/p\/DOX\/docs\/[0-9a-f-]{36}$/);
  const id = page.url().split('/').pop()!;

  // The title starts selected, so typing replaces "Untitled".
  const title = page.getByRole('textbox', { name: 'Title' });
  await expect(title).toBeFocused();
  await page.keyboard.type('Launch plan');
  await page.keyboard.press('Enter');
  await expect(editor(page)).toBeFocused();
  await page.keyboard.type('Ship after @pricing');
  const mentions = page.getByRole('listbox', { name: 'Link a ticket or doc' });
  await expect(mentions.getByRole('option', { name: /DOX-1/ })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(editor(page).locator('[data-ticket-ref="DOX-1"]')).toBeVisible();
  await expect(page.getByText(/Edited by You/)).toBeVisible({ timeout: 5000 });
  await shot(page, 'd-02-editor');

  const saved = await api(page, 'get', `/docs/${id}`);
  expect(saved).toMatchObject({ title: 'Launch plan' });
  expect(saved.bodyMd).toContain('Ship after DOX-1');

  await page.reload();
  await expect(title).toHaveValue('Launch plan');

  // Someone else saves while we're typing: we're asked, nothing is lost.
  await editor(page).click();
  await page.keyboard.press('End');
  await api(page, 'patch', `/docs/${id}`, {
    bodyMd: 'Rewritten elsewhere',
    baseVersion: saved.version,
  });
  await page.keyboard.type(' and the blog post');
  const banner = page.getByRole('alert').filter({ hasText: 'while you were editing' });
  await expect(banner).toBeVisible({ timeout: 5000 });
  await shot(page, 'd-03-conflict');
  await banner.getByRole('button', { name: 'Reload theirs' }).click();
  await expect(banner).toBeHidden();
  await expect(editor(page)).toHaveText('Rewritten elsewhere');
});

test('upload files, filter, pin, delete with undo', async ({ page }) => {
  await page.goto('/helm/p/DOX/docs');
  await page.locator('input[type=file][aria-label="Upload files"]').setInputFiles([
    {
      name: 'research.md',
      mimeType: 'text/markdown',
      buffer: Buffer.from('# Research notes\n\nCompetitor pricing is all over the place.'),
    },
    { name: 'spec.pdf', mimeType: 'application/pdf', buffer: PDF },
  ]);
  await expect(page.getByRole('link', { name: 'Research notes' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'spec.pdf' })).toBeVisible();

  // Markdown became an editable doc.
  await page.getByRole('link', { name: 'Research notes' }).click();
  await expect(editor(page)).toContainText('Competitor pricing');
  await page.goBack();

  // The PDF opens in Helm's viewer, which the server lets Helm (only) frame.
  await page.getByRole('link', { name: 'spec.pdf' }).click();
  const frame = page.locator('iframe[title="spec.pdf"]');
  await expect(frame).toBeVisible();
  const src = await frame.getAttribute('src');
  const pdf = await page.request.get(new URL(src!, page.url()).toString());
  expect(pdf.headers()['x-frame-options']).toBe('SAMEORIGIN');
  await page.goBack();

  // Filter by text inside a doc.
  await page.getByLabel('Filter docs').fill('competitor');
  await expect(page.getByRole('link', { name: 'Research notes' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Launch plan' })).toBeHidden();
  await page.getByLabel('Filter docs').fill('');

  // Pin to the top.
  await page.getByRole('button', { name: 'Actions for Research notes' }).click();
  await page.getByRole('menuitem', { name: 'Pin to top' }).click();
  await expect(page.getByRole('heading', { name: 'Pinned' })).toBeVisible();
  await shot(page, 'd-04-list');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await expect(page.getByRole('link', { name: 'spec.pdf' })).toBeVisible();
  await shot(page, 'd-06-list-phone');
  await page.getByRole('link', { name: 'spec.pdf' }).click();
  await expect(page.getByRole('link', { name: 'Open' })).toBeVisible(); // no framed PDF on phones
  await shot(page, 'd-07-pdf-phone');
  await page.goBack();
  await page.setViewportSize({ width: 1280, height: 860 });

  // Delete, then undo.
  await page.getByRole('button', { name: 'Actions for Launch plan' }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await expect(page.getByRole('link', { name: 'Launch plan' })).toBeHidden();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('link', { name: 'Launch plan' })).toBeVisible();
});

test('link a doc from a ticket, find docs with ⌘K, then clean up', async ({ page }) => {
  await page.goto('/helm/p/DOX?t=DOX-1');
  const description = page
    .getByRole('complementary', { name: /^Ticket / })
    .getByRole('textbox', { name: 'Description' });
  await description.click();
  await page.keyboard.type('Plan: @launch');
  const mentions = page.getByRole('listbox', { name: 'Link a ticket or doc' });
  await expect(mentions.getByRole('option', { name: /Launch plan/ })).toBeVisible();
  await page.keyboard.press('Enter');
  const chip = description.locator('a.helm-doc-ref');
  await expect(chip).toHaveText('Launch plan');
  await page.waitForTimeout(1200); // autosave
  const ticket = await api(page, 'get', '/tickets/DOX-1');
  expect(ticket.descriptionMd).toMatch(/\[Launch plan\]\(doc:[0-9a-f-]{36}\)/);
  await shot(page, 'd-05-doc-chip');

  // ⌘/Ctrl-click opens the doc.
  await chip.click({ modifiers: ['ControlOrMeta'] });
  await expect(page.getByRole('textbox', { name: 'Title' })).toHaveValue('Launch plan');

  // Docs show up in the command palette.
  await page.keyboard.press('ControlOrMeta+k');
  await page.keyboard.type('research');
  await expect(page.getByRole('option', { name: /Research notes/ })).toBeVisible();
  await page.keyboard.press('Escape');

  const del = await page.request.delete('/helm/api/projects/DOX', { data: { confirmKey: 'DOX' } });
  expect(del.ok()).toBe(true);
});
