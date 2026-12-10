import { existsSync, mkdirSync, readdirSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { generateTotp } from '../../src/server/auth/totp.ts';
import {
  Ctx,
  createProject,
  createTicket,
  deleteTicket,
  purgeTrash,
  sweepAttachments,
} from '../../src/server/core/index.ts';
import { createDb } from '../../src/server/db/client.ts';
import { runMigrations } from '../../src/server/db/migrate.ts';
import { createApp } from '../../src/server/http/app.ts';
import { safeFilename, safeMime } from '../../src/server/http/files.ts';
import { fakeDist, silentLog, testConfig } from '../helpers.ts';

const ORIGIN = 'https://admin.example.com';
const config = testConfig({ HELM_PUBLIC_URL: `${ORIGIN}/helm`, HELM_MAX_UPLOAD_MB: '1' });
const { db, sqlite } = createDb(config.dbPath);
runMigrations({ db, sqlite, backupsDir: config.backupsDir, log: silentLog });
const app = createApp({ config, db, sqlite, log: silentLog, version: 't', distDir: fakeDist() });
let cookie = '';

async function req(
  method: string,
  path: string,
  init: { body?: BodyInit; headers?: Record<string, string> } = {},
) {
  return app.request(`http://localhost/helm${path}`, {
    method,
    headers: { origin: ORIGIN, ...(cookie ? { cookie } : {}), ...init.headers },
    body: init.body,
  });
}

async function upload(key: string, filename: string, body: BodyInit, type = 'text/plain') {
  return req('POST', `/api/tickets/${key}/attachments?filename=${encodeURIComponent(filename)}`, {
    body,
    headers: { 'content-type': type },
  });
}

beforeAll(async () => {
  const token = app.auth.setupTokens.issue();
  const begin = await (
    await app.request('http://localhost/helm/auth/setup/begin', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: ORIGIN },
      body: JSON.stringify({ token }),
    })
  ).json();
  const done = await app.request('http://localhost/helm/auth/setup/complete', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: ORIGIN },
    body: JSON.stringify({
      token,
      password: 'correct horse battery staple',
      totpSecret: begin.totpSecret,
      totpCode: generateTotp(begin.totpSecret),
    }),
  });
  cookie = done.headers
    .getSetCookie()
    .find((c) => c.startsWith('helm_session='))!
    .split(';')[0]!;
  const owner = Ctx.owner({ db, sqlite });
  createProject(owner, { name: 'Files', key: 'FIL' });
  createTicket(owner, 'FIL', { title: 'with files' });
});

describe('attachments', () => {
  it('uploads, lists on the ticket, and downloads with safe headers', async () => {
    const res = await upload('FIL-1', 'notes.txt', 'hello attachments');
    expect(res.status).toBe(201);
    const a = await res.json();
    expect(a).toMatchObject({ filename: 'notes.txt', mime: 'text/plain', size: 17 });

    const ticket = await (await req('GET', '/api/tickets/FIL-1')).json();
    expect(ticket.attachments).toEqual([expect.objectContaining({ id: a.id })]);

    const file = await req('GET', `/files/${a.id}`);
    expect(file.status).toBe(200);
    expect(await file.text()).toBe('hello attachments');
    // Text is never rendered as a page: it downloads.
    expect(file.headers.get('content-type')).toBe('application/octet-stream');
    expect(file.headers.get('content-disposition')).toBe("attachment; filename*=UTF-8''notes.txt");
    expect(file.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('shows images inline but always downloads SVG and HTML', async () => {
    const png = await (
      await upload('FIL-1', 'shot.png', new Uint8Array([137, 80, 78, 71]), 'image/png')
    ).json();
    const svg = await (
      await upload('FIL-1', 'x.svg', '<svg onload="alert(1)"/>', 'image/svg+xml')
    ).json();
    const html = await (
      await upload('FIL-1', 'x.html', '<script>alert(1)</script>', 'text/html')
    ).json();
    expect((await req('GET', `/files/${png.id}`)).headers.get('content-disposition')).toMatch(
      /^inline/,
    );
    for (const id of [svg.id, html.id]) {
      const res = await req('GET', `/files/${id}`);
      expect(res.headers.get('content-disposition')).toMatch(/^attachment/);
      expect(res.headers.get('content-type')).toBe('application/octet-stream');
    }
  });

  it('serves byte ranges', async () => {
    const a = await (await upload('FIL-1', 'range.txt', '0123456789')).json();
    const part = await req('GET', `/files/${a.id}`, { headers: { range: 'bytes=2-5' } });
    expect(part.status).toBe(206);
    expect(part.headers.get('content-range')).toBe('bytes 2-5/10');
    expect(await part.text()).toBe('2345');
    const tail = await req('GET', `/files/${a.id}`, { headers: { range: 'bytes=-3' } });
    expect(await tail.text()).toBe('789');
    expect((await req('GET', `/files/${a.id}`, { headers: { range: 'bytes=50-' } })).status).toBe(
      416,
    );
  });

  it('enforces the size limit on the bytes received, and leaves no temp files', async () => {
    const big = new Uint8Array(1024 * 1024 + 1);
    // A stream has no Content-Length, so the cap must hold while streaming.
    const stream = new ReadableStream({
      start(c) {
        c.enqueue(big);
        c.close();
      },
    });
    const res = await app.request(
      `http://localhost/helm/api/tickets/FIL-1/attachments?filename=big.bin`,
      {
        method: 'POST',
        headers: { origin: ORIGIN, cookie, 'content-type': 'application/octet-stream' },
        body: stream,
        // @ts-expect-error Node's fetch needs this for stream bodies
        duplex: 'half',
      },
    );
    expect(res.status).toBe(413);
    expect(readdirSync(join(config.attachmentsDir, '.tmp'))).toEqual([]);
  });

  it('requires a session to download', async () => {
    const a = await (await upload('FIL-1', 'private.txt', 'secret')).json();
    const res = await app.request(`http://localhost/helm/files/${a.id}`);
    expect(res.status).toBe(401);
  });

  it('soft-deletes, and storage cleanup removes files no ticket refers to', async () => {
    const owner = Ctx.owner({ db, sqlite });
    createTicket(owner, 'FIL', { title: 'doomed' });
    const a = await (await upload('FIL-2', 'gone.txt', 'bye')).json();
    expect((await req('DELETE', `/api/attachments/${a.id}`)).status).toBe(204);
    expect((await req('GET', `/files/${a.id}`)).status).toBe(404);

    // A stray file older than a day (e.g. from an interrupted upload) is swept.
    const stray = join(config.attachmentsDir, 'ff', 'ff', 'stray');
    mkdirSync(join(config.attachmentsDir, 'ff', 'ff'), { recursive: true });
    writeFileSync(stray, 'x');
    const old = (Date.now() - 2 * 86_400_000) / 1000;
    utimesSync(stray, old, old);

    // Purging the ticket (after 30 days) cascades its rows; the sweep removes the files.
    deleteTicket(owner, 'FIL-2');
    const later = new Ctx(
      { db, sqlite, now: () => Date.now() + 31 * 86_400_000 },
      { actor: 'owner' },
    );
    purgeTrash(later, { olderThanRetention: true });
    const swept = sweepAttachments(later, config.attachmentsDir);
    expect(swept.files).toBeGreaterThanOrEqual(2);
    expect(existsSync(stray)).toBe(false);
    // Files of live tickets are untouched.
    const live = await (await req('GET', '/api/tickets/FIL-1')).json();
    expect((await req('GET', `/files/${live.attachments[0].id}`)).status).toBe(200);
  });

  it('sanitizes names and types', () => {
    expect(safeFilename('../../etc/passwd')).toBe('_.._etc_passwd');
    expect(safeFilename('\u0000')).toBe('_');
    expect(safeFilename('')).toBe('file');
    expect(safeMime('text/html; charset=utf-8')).toBe('text/html');
    expect(safeMime('evil\r\nX-Header: 1')).toBe('application/octet-stream');
  });
});

describe('project docs over HTTP', () => {
  const json = (body: unknown) => ({
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  });
  const uploadDoc = (filename: string, body: BodyInit, type: string) =>
    req('POST', `/api/projects/FIL/docs/upload?filename=${encodeURIComponent(filename)}`, {
      body,
      headers: { 'content-type': type },
    });

  it('creates and saves docs, answering a stale save with 409 and the current doc', async () => {
    const created = await req('POST', '/api/projects/FIL/docs', json({ title: 'Plan' }));
    expect(created.status).toBe(201);
    const doc = await created.json();
    const saved = await req('PATCH', `/api/docs/${doc.id}`, json({ bodyMd: 'v2', baseVersion: 1 }));
    expect((await saved.json()).version).toBe(2);

    const stale = await req('PATCH', `/api/docs/${doc.id}`, json({ bodyMd: 'x', baseVersion: 1 }));
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({
      error: 'conflict',
      current: { id: doc.id, bodyMd: 'v2', version: 2 },
    });

    const list = await (await req('GET', '/api/projects/FIL/docs')).json();
    expect(list.map((d: { title: string }) => d.title)).toContain('Plan');
    const hits = await (await req('GET', '/api/docs/search?q=plan&project=FIL')).json();
    expect(hits[0].document.id).toBe(doc.id);
  });

  it('imports Markdown as a doc and serves PDFs framable by Helm only', async () => {
    const md = await uploadDoc('notes.md', '# Notes\n\nHello', 'text/markdown');
    expect(await md.json()).toMatchObject({ kind: 'doc', title: 'Notes', bodyMd: 'Hello' });

    const pdf = await (await uploadDoc('spec.pdf', '%PDF-1.7', 'application/pdf')).json();
    expect(pdf).toMatchObject({ kind: 'file', file: { mime: 'application/pdf' } });
    const served = await req('GET', `/files/${pdf.file.attachmentId}`);
    expect(served.headers.get('x-frame-options')).toBe('SAMEORIGIN');
    expect(served.headers.get('content-security-policy')).toContain("frame-ancestors 'self'");

    const png = await (await uploadDoc('shot.png', 'png', 'image/png')).json();
    const img = await req('GET', `/files/${png.file.attachmentId}`);
    expect(img.headers.get('x-frame-options')).toBe('DENY');
    expect(img.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
  });

  it('moves docs to the Trash and restores them', async () => {
    const doc = await (
      await req('POST', '/api/projects/FIL/docs', json({ title: 'Bin me' }))
    ).json();
    expect((await req('DELETE', `/api/docs/${doc.id}`)).status).toBe(204);
    expect((await req('GET', `/api/docs/${doc.id}`)).status).toBe(404);
    const trash = await (await req('GET', '/api/trash')).json();
    expect(trash).toContainEqual(expect.objectContaining({ kind: 'document', id: doc.id }));
    expect((await req('POST', `/api/trash/document/${doc.id}/restore`)).status).toBe(204);
    expect((await req('GET', `/api/docs/${doc.id}`)).status).toBe(200);
  });
});
