import { Hono } from 'hono';
import { secureHeaders } from 'hono/secure-headers';
import type { Config } from '../config.ts';
import type { Sqlite } from '../db/client.ts';
import type { Logger } from '../logger.ts';
import { createSpaHandler } from './static.ts';

export interface AppDeps {
  config: Config;
  sqlite: Sqlite;
  log: Logger;
  version: string;
  distDir: string;
}

/**
 * Builds the HTTP app. Everything is mounted under the configured base path
 * (e.g. "/helm"); Caddy proxies without stripping the prefix, which keeps
 * redirects, cookies, and absolute URLs correct.
 */
export function createApp(deps: AppDeps) {
  const { config, sqlite, log, version, distDir } = deps;
  const base = config.basePath; // "" or "/helm"
  const spa = createSpaHandler({ distDir, basePath: base, version });
  if (!spa.hasBuild) log.warn({ distDir }, 'web build not found; UI routes will return 503');

  const helm = new Hono();

  helm.use(
    '*',
    secureHeaders({
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        // Editor and UI primitives set inline style attributes.
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        connectSrc: ["'self'"],
        fontSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
      },
      strictTransportSecurity: config.secureCookies ? 'max-age=31536000; includeSubDomains' : false,
      referrerPolicy: 'same-origin',
      xFrameOptions: 'DENY',
    }),
  );

  helm.get('/healthz', (c) => {
    sqlite.prepare('SELECT 1').get();
    return c.json({ ok: true, version });
  });

  // Reserved server namespaces: never fall through to the SPA.
  for (const ns of ['/api', '/auth', '/mcp', '/files', '/events']) {
    helm.all(`${ns}/*`, (c) => c.json({ error: 'not_found' }, 404));
    helm.all(ns, (c) => c.json({ error: 'not_found' }, 404));
  }

  helm.get('/*', (c) => {
    const rel = c.req.path.slice(base.length).replace(/^\/+/, '');
    return spa.handle(c, rel);
  });

  const app = new Hono();
  if (base) {
    // "/helm" → "/helm/" so relative asset URLs resolve against the base.
    app.get(base, (c) => c.redirect(`${base}/`, 308));
    app.route(base, helm);
  } else {
    app.route('/', helm);
  }

  app.onError((err, c) => {
    log.error({ err, path: c.req.path }, 'unhandled error');
    return c.json({ error: 'internal_error' }, 500);
  });

  return app;
}
