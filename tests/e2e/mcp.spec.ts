import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { expect, test } from '@playwright/test';
import { E2E_PORT } from '../../playwright.config.ts';
import { shot, signInFresh } from './helpers.ts';

const MCP_URL = `http://localhost:${E2E_PORT}/helm/mcp`;

async function agent(secret: string) {
  const client = new Client({ name: 'e2e-agent', version: '1' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(MCP_URL), {
      requestInit: { headers: { authorization: `Bearer ${secret}` } },
    }),
  );
  return async (name: string, args: Record<string, unknown>) => {
    const res = (await client.callTool({ name, arguments: args })) as CallToolResult;
    if (res.isError) throw new Error(JSON.stringify(res.content));
    return res;
  };
}

test('connect an agent with a token, watch it work, then revoke it', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 860 });
  await signInFresh(page);
  await page.request.post('/helm/api/projects', { data: { name: 'Agents', key: 'AGT' } });
  await page.request.post('/helm/api/projects/AGT/tickets', {
    data: { title: 'Write the changelog', status: 'todo' },
  });

  // Create a token in Settings
  await page.goto('/helm/settings');
  await expect(page.getByText('No agents connected yet')).toBeVisible();
  await page.getByRole('button', { name: 'New token' }).click();
  await page.getByLabel('Name').fill('Claude Code');
  await page.waitForTimeout(250); // let the dialog finish animating in for the screenshot
  await shot(page, 'p4-01-new-token');
  await page.getByRole('button', { name: 'Create token' }).click();

  const dialog = page.getByRole('dialog', { name: 'Connect “Claude Code”' });
  await expect(dialog.getByLabel('Claude Code setup')).toContainText('claude mcp add');
  await expect(dialog.getByLabel('Claude Code setup')).toContainText(MCP_URL);
  await shot(page, 'p4-02-connect');
  await dialog.getByRole('tab', { name: 'Token only' }).click();
  const secret = (await dialog.getByLabel('Token only setup').textContent())!.trim();
  expect(secret).toMatch(/^helm_\w+$/);
  await dialog.getByRole('button', { name: 'Done' }).click();

  // The agent works a ticket over MCP
  const call = await agent(secret);
  await call('start_work', { key: 'AGT-1' });
  await page.goto('/helm/p/AGT');
  const card = page.locator('article[data-ticket="AGT-1"]');
  await expect(page.getByRole('region', { name: 'In Progress' })).toContainText(
    'Write the changelog',
  );
  await expect(card).toContainText('Claude Code');

  await call('post_progress', { key: 'AGT-1', bodyMd: 'Drafted the 1.0 section.' });
  await call('complete_work', {
    key: 'AGT-1',
    summaryMd: 'Changelog written.',
    links: [{ url: 'https://github.com/example/helm/pull/3' }],
  });
  await page.reload();
  await expect(page.getByRole('region', { name: 'In Review' })).toContainText(
    'Write the changelog',
  );
  await card.click();
  const peek = page.getByRole('complementary', { name: /^Ticket / });
  await expect(peek).toContainText('Changelog written.');
  await expect(peek).toContainText('Drafted the 1.0 section.');
  await shot(page, 'p4-03-agent-work');

  await page.goto('/helm/activity');
  await expect(page.getByRole('main')).toContainText('Claude Code');

  // Revoke: listed as used, then stops working immediately
  await page.goto('/helm/settings');
  await expect(page.getByText(/used just now/)).toBeVisible();
  await page.getByRole('button', { name: 'Revoke' }).click();
  await page.getByRole('button', { name: 'Revoke token' }).click();
  await expect(page.getByText('No agents connected yet')).toBeVisible();
  await shot(page, 'p4-04-revoked');
  await expect(agent(secret)).rejects.toThrow();

  // Leave a clean slate for the next spec (it starts from an empty install).
  const del = await page.request.delete('/helm/api/projects/AGT', { data: { confirmKey: 'AGT' } });
  expect(del.ok()).toBe(true);
});
