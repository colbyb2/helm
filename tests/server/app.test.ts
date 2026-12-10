import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/server/http/app.ts';
import { createDb } from '../../src/server/db/client.ts';
import { fakeDist, silentLog, testConfig } from '../helpers.ts';

function setup(publicUrl = 'https://admin.example.com/helm') {
  const config = testConfig({ HELM_PUBLIC_URL: publicUrl });
  const { db, sqlite } = createDb(config.dbPath);
  const app = createApp({
    config,
    db,
    sqlite,
    log: silentLog,
    version: '1.2.3',
    distDir: fakeDist(),
  });
  return (path: string) => app.request(`http://localhost${path}`);
}

describe('HTTP app under /helm', () => {
  const get = setup();

  it('reports health', async () => {
    const res = await get('/helm/healthz');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, version: '1.2.3' });
  });

  it('redirects the bare base path to a trailing slash', async () => {
    const res = await get('/helm');
    expect(res.status).toBe(308);
    expect(res.headers.get('location')).toBe('/helm/');
  });

  it('serves index.html with the runtime base path injected for any client route', async () => {
    const res = await get('/helm/projects/WEB/board');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-cache');
    const html = await res.text();
    expect(html).toContain('<base href="/helm/">');
    expect(html).toContain('{"basePath":"/helm","version":"1.2.3"}');
  });

  it('serves hashed assets as immutable', async () => {
    const res = await get('/helm/assets/app-abc123.js');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('immutable');
  });

  it('404s missing assets instead of returning the SPA', async () => {
    expect((await get('/helm/assets/missing.js')).status).toBe(404);
  });

  it('never serves files outside the build directory', async () => {
    for (const probe of ['/helm/..%2f..%2fpackage.json', '/helm/%2e%2e/%2e%2e/package.json']) {
      const body = await (await get(probe)).text();
      expect(body).not.toContain('"name"');
    }
  });

  it('serves a PWA manifest scoped to the base path', async () => {
    const res = await get('/helm/manifest.webmanifest');
    expect(res.headers.get('content-type')).toContain('application/manifest+json');
    const m = await res.json();
    expect(m).toMatchObject({ start_url: '/helm/', scope: '/helm/', display: 'standalone' });
    expect(m.icons.map((i: { src: string }) => i.src)).toContain('/helm/icons/icon-512.png');
  });

  it('keeps server namespaces out of the SPA fallback', async () => {
    for (const path of ['/helm/api/nope', '/helm/mcp', '/helm/auth/x', '/helm/files/1']) {
      const res = await get(path);
      // 404, 401 for /api (session required before routing) or 405 for GET /mcp
      // (POST only) — never the SPA page.
      expect([401, 404, 405]).toContain(res.status);
      expect(res.headers.get('content-type')).toContain('application/json');
    }
  });

  it('does not answer outside the base path', async () => {
    expect((await get('/')).status).toBe(404);
    expect((await get('/other/thing')).status).toBe(404);
  });

  it('sets strict security headers', async () => {
    const res = await get('/helm/');
    const csp = res.headers.get('content-security-policy') ?? '';
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect(res.headers.get('strict-transport-security')).toContain('max-age=');
  });
});

describe('HTTP app at root', () => {
  const get = setup('http://localhost:3100/');

  it('serves the SPA and health at "/"', async () => {
    expect((await get('/healthz')).status).toBe(200);
    const html = await (await get('/anything')).text();
    expect(html).toContain('<base href="/">');
  });
});
