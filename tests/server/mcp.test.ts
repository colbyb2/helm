import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { beforeAll, describe, expect, it } from 'vitest';
import { generateTotp } from '../../src/server/auth/totp.ts';
import { createDb } from '../../src/server/db/client.ts';
import { runMigrations } from '../../src/server/db/migrate.ts';
import { createApp } from '../../src/server/http/app.ts';
import { isPublicAddress } from '../../src/server/mcp/fetch-url.ts';
import { fakeDist, silentLog, testConfig } from '../helpers.ts';

const ORIGIN = 'https://admin.example.com';
type App = ReturnType<typeof createApp>;

let app: App;
let api: (method: string, path: string, body?: unknown) => Promise<Response>;

beforeAll(async () => {
  const config = testConfig({ HELM_PUBLIC_URL: `${ORIGIN}/helm`, HELM_TOKEN_RATE_LIMIT: '1000' });
  const { db, sqlite } = createDb(config.dbPath);
  runMigrations({ db, sqlite, backupsDir: config.backupsDir, log: silentLog });
  app = createApp({ config, db, sqlite, log: silentLog, version: 't', distDir: fakeDist() });
  let cookie = '';
  api = async (method, path, body) => {
    const res = await app.request(`${ORIGIN}/helm${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(method !== 'GET' ? { origin: ORIGIN } : {}),
        ...(cookie ? { cookie } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.getSetCookie().find((c) => c.startsWith('helm_session='));
    if (set) cookie = set.split(';')[0]!;
    return res;
  };
  const token = app.auth.setupTokens.issue();
  const begin = await (await api('POST', '/auth/setup/begin', { token })).json();
  await api('POST', '/auth/setup/complete', {
    token,
    password: 'correct horse battery staple',
    totpSecret: begin.totpSecret,
    totpCode: generateTotp(begin.totpSecret),
  });
});

/** Creates a token through the owner's API, as the Settings page does. */
async function newToken(body: Record<string, unknown>) {
  const res = await api('POST', '/api/tokens', body);
  expect(res.status).toBe(201);
  return (await res.json()) as { secret: string; token: { id: string } };
}

/** An MCP client talking to the in-process app over Streamable HTTP. */
async function connect(secret: string) {
  const client = new Client({ name: 'test-agent', version: '1' });
  const transport = new StreamableHTTPClientTransport(new URL(`${ORIGIN}/helm/mcp`), {
    requestInit: { headers: { authorization: `Bearer ${secret}` } },
    fetch: async (url, init) => app.request(String(url), init as RequestInit),
  });
  await client.connect(transport);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const res = (await client.callTool({ name, arguments: args })) as CallToolResult;
    const text = res.content
      .filter((c) => c.type === 'text')
      .map((c) => (c as { text: string }).text)
      .join('\n');
    return { ...res, text };
  };
  return { client, call };
}

describe('MCP server', () => {
  it('requires a valid bearer token', async () => {
    const post = (headers: Record<string, string>) =>
      app.request(`${ORIGIN}/helm/mcp`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          ...headers,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      });
    const none = await post({});
    expect(none.status).toBe(401);
    expect(none.headers.get('www-authenticate')).toContain('Bearer');
    expect((await post({ authorization: 'Bearer helm_bogus' })).status).toBe(401);
    // A browser session doesn't open the MCP endpoint.
    expect((await app.request(`${ORIGIN}/helm/mcp`, { method: 'GET' })).status).toBe(405);
  });

  it('lets an agent plan an epic and work a ticket end to end', async () => {
    const { secret } = await newToken({ name: 'Claude Code', scope: 'read-write' });
    const { client, call } = await connect(secret);

    const tools = (await client.listTools()).tools.map((t) => t.name);
    expect(tools).toEqual(
      expect.arrayContaining(['search_tickets', 'create_tickets', 'start_work', 'complete_work']),
    );
    expect(tools.length).toBeGreaterThanOrEqual(30);
    expect(client.getInstructions()).toContain('start_work');

    expect((await call('create_project', { name: 'Website', key: 'web' })).text).toContain('WEB');
    await call('create_epic', { projectKey: 'WEB', title: 'Auth' });
    const planned = await call('create_tickets', {
      projectKey: 'WEB',
      epic: 'auth',
      tickets: [{ title: 'Login form', priority: 3 }, { title: 'Session cookie' }],
    });
    expect(planned.text).toContain('WEB-1 · Backlog · High · "Login form" · epic "Auth"');
    await call('add_relation', { key: 'WEB-2', type: 'blocked_by', otherKey: 'WEB-1' });

    const found = await call('search_tickets', {
      projectKeys: ['WEB'],
      epic: 'Auth',
      claimed: false,
    });
    expect(found.text).toContain('WEB-2');
    expect(found.structuredContent).toMatchObject({ items: expect.any(Array) });

    const started = await call('start_work', { key: 'web-2' });
    expect(started.text).toContain('You’re working on WEB-2');
    expect(started.text).toContain('blocked by WEB-1 (Backlog)');
    expect(started.text).toContain('Claimed by: Claude Code');

    await call('post_progress', { key: 'WEB-2', bodyMd: 'Cookie is set; testing expiry.' });
    const done = await call('complete_work', {
      key: 'WEB-2',
      summaryMd: 'Added the session cookie.',
      links: [{ url: 'https://github.com/o/r/pull/12', title: 'PR #12' }],
    });
    expect(done.text).toContain('WEB-2 · In Review');

    const ticket = await call('get_ticket', { key: 'WEB-2' });
    expect(ticket.text).toContain('[PR #12](https://github.com/o/r/pull/12)');
    expect(ticket.text).toMatch(/\*\*Claude Code\*\* · completion/);

    const summary = await call('summarize', { projectKey: 'WEB', epic: 'Auth' });
    expect(summary.text).toContain('Claude Code completed work on WEB-2');

    // The owner's activity feed names the agent.
    const boot = await (await api('GET', '/api/bootstrap')).json();
    expect(Object.values(boot.actors)).toContain('Claude Code');
  });

  it('turns core errors into actionable tool errors', async () => {
    const { secret } = await newToken({ name: 'Read-only bot', scope: 'read' });
    const { call } = await connect(secret);
    const denied = await call('create_project', { name: 'Nope', key: 'NOPE' });
    expect(denied.isError).toBe(true);
    expect(denied.text).toContain("isn't allowed to make changes");

    const missing = await call('get_project', { projectKey: 'ZZZ' });
    expect(missing.isError).toBe(true);
    expect(missing.text).toMatch(/No project with key "ZZZ"[\s\S]*Existing projects: WEB/);

    const badEpic = await call('search_tickets', { projectKeys: ['WEB'], epic: 'Billing' });
    expect(badEpic.text).toContain('Available epics: "Auth"');
  });

  it('keeps project-restricted tokens inside their projects', async () => {
    await api('POST', '/api/projects', { name: 'Private', key: 'PRV' });
    await api('POST', '/api/projects/PRV/tickets', { title: 'Hidden' });
    const { secret } = await newToken({
      name: 'Web only',
      scope: 'read-write',
      projectKeys: ['WEB'],
    });
    const { call } = await connect(secret);
    expect((await call('list_projects')).text).not.toContain('PRV');
    expect((await call('get_ticket', { key: 'PRV-1' })).isError).toBe(true);
    expect((await call('create_project', { name: 'X', key: 'XX' })).text).toContain(
      'limited to specific projects',
    );
  });

  it('uploads and reads attachments, with signed links for other files', async () => {
    const { secret } = await newToken({ name: 'Uploader', scope: 'read-write' });
    const { call } = await connect(secret);

    const notes = await call('upload_attachment', {
      key: 'WEB-1',
      filename: 'notes.md',
      contentBase64: Buffer.from('# Findings\nAll good.').toString('base64'),
    });
    const notesId = (notes.structuredContent as { id: string }).id;
    expect(notes.text).toContain(`attachment:${notesId}`);
    expect((await call('get_attachment', { attachmentId: notesId })).text).toContain('All good.');

    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64',
    );
    const img = await call('upload_attachment', {
      key: 'WEB-1',
      filename: 'dot.png',
      contentBase64: png.toString('base64'),
    });
    const imgRead = await call('get_attachment', {
      attachmentId: (img.structuredContent as { id: string }).id,
    });
    expect(imgRead.content.find((c) => c.type === 'image')).toMatchObject({
      mimeType: 'image/png',
    });

    // Larger than the SDK's default 4 MB request cap.
    const big = await call('upload_attachment', {
      key: 'WEB-1',
      filename: 'big.bin',
      contentBase64: Buffer.alloc(6 * 1024 * 1024, 7).toString('base64'),
    });
    expect(big.isError).toBeFalsy();
    expect((big.structuredContent as { size: number }).size).toBe(6 * 1024 * 1024);

    const bin = await call('upload_attachment', {
      key: 'WEB-1',
      filename: 'blob.bin',
      contentBase64: Buffer.from([0, 1, 2, 3, 255]).toString('base64'),
    });
    const binRead = await call('get_attachment', {
      attachmentId: (bin.structuredContent as { id: string }).id,
    });
    const url = (binRead.structuredContent as { downloadUrl: string }).downloadUrl;
    expect(url).toMatch(/^https:\/\/admin\.example\.com\/helm\/files\/.+\?exp=\d+&sig=/);

    const download = await app.request(url);
    expect(download.status).toBe(200);
    expect(Buffer.from(await download.arrayBuffer())).toEqual(Buffer.from([0, 1, 2, 3, 255]));
    expect((await app.request(url.replace(/sig=.{4}/, 'sig=AAAA'))).status).toBe(403);
    expect((await app.request(url.split('?')[0]!)).status).toBe(401); // no session, no signature
  });

  it('reads and edits project docs, guarding against overwriting newer edits', async () => {
    const { secret } = await newToken({ name: 'Doc writer', scope: 'read-write-delete' });
    const { call } = await connect(secret);
    await call('create_project', { name: 'Docs', key: 'DOC' });

    const created = await call('create_doc', {
      projectKey: 'DOC',
      title: 'Launch plan',
      bodyMd: '## Goals\n\n- Ship v1\n- Write docs',
    });
    const id = (created.structuredContent as { id: string }).id;
    expect((await call('get_project', { projectKey: 'DOC' })).text).toContain('Launch plan');
    expect((await call('list_docs', { projectKey: 'DOC', query: 'ship' })).text).toContain(
      '**Ship**',
    );

    const read = await call('get_doc', { id });
    expect(read.text).toContain('version 1');
    expect(read.text).toContain('- Ship v1');

    const edited = await call('edit_doc', { id, oldText: '- Ship v1', newText: '- Ship v1.1' });
    expect(edited.text).toContain('version 2');
    const stale = await call('update_doc', { id, bodyMd: 'overwrite', expectedVersion: 1 });
    expect(stale.isError).toBe(true);
    expect(stale.text).toContain('changed since you loaded it');

    const md = Buffer.from('# Research\n\nNotes').toString('base64');
    const imported = await call('upload_file', {
      projectKey: 'DOC',
      filename: 'research.md',
      contentBase64: md,
    });
    expect(imported.text).toContain('Imported as a doc: Research');
    const pdf = await call('upload_file', {
      projectKey: 'DOC',
      filename: 'spec.pdf',
      contentBase64: Buffer.from('%PDF-1.7').toString('base64'),
    });
    expect(pdf.text).toContain('application/pdf');
    const pdfId = (pdf.structuredContent as { id: string }).id;
    expect((await call('get_doc', { id: pdfId })).text).toMatch(/Download \(valid 15 minutes/);

    expect((await call('delete_doc', { id })).text).toContain('in the Trash');
    expect((await call('get_doc', { id })).isError).toBe(true);
    expect((await call('restore_doc', { id })).text).toContain('Restored: Launch plan');
  });

  it('refuses to fetch private or non-https URLs', async () => {
    const { secret } = await newToken({ name: 'Fetcher', scope: 'read-write' });
    const { call } = await connect(secret);
    for (const url of [
      'http://example.com/a.txt',
      'https://127.0.0.1/a.txt',
      'https://[::1]/a.txt',
      'https://169.254.169.254/latest/meta-data',
      'https://localhost/a.txt',
    ]) {
      const res = await call('upload_attachment', { key: 'WEB-1', url });
      expect(res.isError, url).toBe(true);
    }
    expect(isPublicAddress('10.1.2.3')).toBe(false);
    expect(isPublicAddress('::ffff:192.168.1.1')).toBe(false);
    expect(isPublicAddress('fd00::1')).toBe(false);
    expect(isPublicAddress('93.184.216.34')).toBe(true);
    expect(isPublicAddress('2606:4700::1111')).toBe(true);
  });

  it('manages tokens only for a signed-in owner, and revocation is immediate', async () => {
    const { secret, token } = await newToken({ name: 'Temp', scope: 'read' });
    const listed = await (await api('GET', '/api/tokens')).json();
    expect(listed.find((t: { id: string }) => t.id === token.id)).not.toHaveProperty('secret');
    const { call } = await connect(secret);
    expect((await call('list_projects')).isError).toBeFalsy();

    expect((await api('DELETE', `/api/tokens/${token.id}`)).status).toBe(200);
    await expect(connect(secret)).rejects.toThrow();
  });
});
