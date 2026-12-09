import { beforeAll, describe, expect, it } from 'vitest';
import { generateTotp } from '../../src/server/auth/totp.ts';
import { createDb } from '../../src/server/db/client.ts';
import { runMigrations } from '../../src/server/db/migrate.ts';
import { createApp } from '../../src/server/http/app.ts';
import { fakeDist, silentLog, testConfig } from '../helpers.ts';

const ORIGIN = 'https://admin.example.com';

/** One signed-in app shared by the file; tests use distinct project keys. */
let req: (
  method: string,
  path: string,
  body?: unknown,
  headers?: Record<string, string>,
) => Promise<Response>;

beforeAll(async () => {
  const config = testConfig({ HELM_PUBLIC_URL: `${ORIGIN}/helm` });
  const { db, sqlite } = createDb(config.dbPath);
  runMigrations({ db, sqlite, backupsDir: config.backupsDir, log: silentLog });
  const app = createApp({ config, db, sqlite, log: silentLog, version: 't', distDir: fakeDist() });
  let cookie = '';
  req = async (method, path, body, headers = {}) => {
    const res = await app.request(`http://localhost/helm${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(method !== 'GET' ? { origin: ORIGIN } : {}),
        ...(cookie ? { cookie } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.getSetCookie().find((c) => c.startsWith('helm_session='));
    if (set) cookie = set.split(';')[0]!;
    return res;
  };
  const token = app.auth.setupTokens.issue();
  const begin = await (await req('POST', '/auth/setup/begin', { token })).json();
  await req('POST', '/auth/setup/complete', {
    token,
    password: 'correct horse battery staple',
    totpSecret: begin.totpSecret,
    totpCode: generateTotp(begin.totpSecret),
  });
});

const json = async (res: Response) => ({ status: res.status, body: await res.json() });

describe('domain API', () => {
  it('runs a ticket through its lifecycle', async () => {
    expect((await req('POST', '/api/projects', { name: 'Website', key: 'WEB' })).status).toBe(201);
    const created = await json(
      await req('POST', '/api/projects/WEB/tickets', { title: 'Fix login', priority: 3 }),
    );
    expect(created).toMatchObject({ status: 201, body: { key: 'WEB-1', priority: 3 } });

    await req('PATCH', '/api/tickets/WEB-1', { status: 'in_progress' });
    await req('POST', '/api/tickets/WEB-1/comments', { bodyMd: 'On it' });
    const detail = await json(await req('GET', '/api/tickets/web-1'));
    expect(detail.body).toMatchObject({ status: 'in_progress', commentCount: 1 });

    const focus = await json(await req('GET', '/api/focus?today=2026-12-09'));
    expect(focus.body.inProgress.map((t: { key: string }) => t.key)).toContain('WEB-1');

    const search = await json(await req('GET', '/api/search?q=login'));
    expect(search.body[0].key).toBe('WEB-1');

    const activity = await json(await req('GET', '/api/activity?ticket=WEB-1'));
    expect(activity.body.items.length).toBeGreaterThanOrEqual(3);

    expect((await req('DELETE', '/api/tickets/WEB-1')).status).toBe(204);
    const trash = await json(await req('GET', '/api/trash'));
    expect(trash.body).toEqual([expect.objectContaining({ kind: 'ticket', ticketKey: 'WEB-1' })]);
    expect((await req('POST', '/api/tickets/WEB-1/restore')).status).toBe(200);
  });

  it('serves the board with an ETag and answers 304 when unchanged', async () => {
    await req('POST', '/api/projects', { name: 'Board', key: 'BRD' });
    await req('POST', '/api/projects/BRD/tickets', { title: 'one' });
    const first = await req('GET', '/api/projects/BRD/tickets');
    const etag = first.headers.get('etag')!;
    expect(etag).toMatch(/^W\//);
    expect(await first.json()).toHaveLength(1);

    expect(
      (await req('GET', '/api/projects/BRD/tickets', undefined, { 'if-none-match': etag })).status,
    ).toBe(304);
    await req('PATCH', '/api/tickets/BRD-1', { title: 'renamed' });
    const after = await req('GET', '/api/projects/BRD/tickets', undefined, {
      'if-none-match': etag,
    });
    expect(after.status).toBe(200);
  });

  it('maps domain errors to statuses with hints', async () => {
    const missing = await json(await req('GET', '/api/tickets/NOPE-1'));
    expect(missing).toMatchObject({ status: 404, body: { error: 'not_found', hints: [] } });

    await req('POST', '/api/projects', { name: 'Dup', key: 'DUP' });
    const dup = await json(await req('POST', '/api/projects', { name: 'Dup 2', key: 'DUP' }));
    expect(dup).toMatchObject({ status: 409, body: { error: 'conflict' } });

    const bad = await json(await req('POST', '/api/projects/DUP/tickets', { title: '' }));
    expect(bad).toMatchObject({ status: 400, body: { error: 'validation_failed' } });

    expect((await req('GET', '/api/focus')).status).toBe(400);
  });

  it('runs filtered queries and bulk updates', async () => {
    await req('POST', '/api/projects', { name: 'Query', key: 'QRY' });
    for (const title of ['alpha', 'beta', 'gamma'])
      await req('POST', '/api/projects/QRY/tickets', { title });
    expect(
      (
        await req('POST', '/api/tickets/bulk', {
          keys: ['QRY-1', 'QRY-2'],
          changes: { priority: 4 },
        })
      ).status,
    ).toBe(204);
    const result = await json(
      await req('POST', '/api/tickets/query', { projectKeys: ['QRY'], priorities: [4] }),
    );
    expect(result.body.items.map((t: { key: string }) => t.key).sort()).toEqual(['QRY-1', 'QRY-2']);
  });

  it('requires recent re-auth for destructive project deletion', async () => {
    await req('POST', '/api/projects', { name: 'Doomed', key: 'DMD' });
    // The setup sign-in counts as fresh re-auth, so this goes through.
    expect((await req('DELETE', '/api/projects/DMD', { confirmKey: 'DMD' })).status).toBe(204);
  });
});

describe('domain API access', () => {
  it('rejects signed-out requests', async () => {
    const config = testConfig({ HELM_PUBLIC_URL: `${ORIGIN}/helm` });
    const { db, sqlite } = createDb(config.dbPath);
    runMigrations({ db, sqlite, backupsDir: config.backupsDir, log: silentLog });
    const app = createApp({
      config,
      db,
      sqlite,
      log: silentLog,
      version: 't',
      distDir: fakeDist(),
    });
    expect((await app.request('http://localhost/helm/api/bootstrap')).status).toBe(401);
  });
});
