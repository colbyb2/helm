import { Hono } from 'hono';
import { secureHeaders } from 'hono/secure-headers';
import { AuthError, createAuthService, type AuthService } from '../auth/service.ts';
import type { Config } from '../config.ts';
import type { Db, Sqlite } from '../db/client.ts';
import type { Logger } from '../logger.ts';
import { CoreError } from '../core/index.ts';
import { domainRoutes } from './api/domain.ts';
import { fileRoutes } from './files.ts';
import { mcpRoutes } from '../mcp/server.ts';
import { securityRoutes } from './api/security.ts';
import { createAuthKit } from './auth.ts';
import { HttpError, clientIp, type AppEnv } from './context.ts';
import { createSpaHandler } from './static.ts';

export interface AppDeps {
  config: Config;
  db: Db;
  sqlite: Sqlite;
  log: Logger;
  version: string;
  distDir: string;
  auth?: AuthService;
}

const SERVER_NAMESPACES = ['/api', '/auth', '/mcp', '/files', '/events'];

const AUTH_ERROR_STATUS = {
  invalid_credentials: 401,
  passkey_failed: 401,
  invalid_setup_token: 403,
  already_set_up: 409,
  weak_password: 400,
} as const;

const CORE_ERROR_STATUS = {
  not_found: 404,
  validation: 400,
  conflict: 409,
  forbidden: 403,
} as const;

/**
 * Builds the HTTP app. Everything is mounted under the configured base path
 * (e.g. "/helm"); Caddy proxies without stripping the prefix, which keeps
 * redirects, cookies, and absolute URLs correct.
 */
export function createApp(deps: AppDeps) {
  const { config, db, sqlite, log, version, distDir } = deps;
  const base = config.basePath; // "" or "/helm"
  const auth = deps.auth ?? createAuthService({ db, sqlite, config });
  const kit = createAuthKit({ auth, config, log });
  const spa = createSpaHandler({ distDir, basePath: base, version });
  if (!spa.hasBuild) log.warn({ distDir }, 'web build not found; UI routes will return 503');

  const helm = new Hono<AppEnv>();

  // PDFs open in Helm's own viewer (an iframe on the same origin), so they
  // alone may be framed by Helm itself. Registered before secureHeaders so
  // it runs after it, and other sites still can't frame anything.
  helm.use('/files/*', async (c, next) => {
    await next();
    if (c.res.headers.get('content-type') === 'application/pdf') {
      c.res.headers.set('X-Frame-Options', 'SAMEORIGIN');
      const csp = c.res.headers.get('content-security-policy');
      if (csp)
        c.res.headers.set(
          'Content-Security-Policy',
          csp.replace("frame-ancestors 'none'", "frame-ancestors 'self'"),
        );
    }
  });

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
        // Only Helm's own PDFs are ever framed (see /files above).
        frameSrc: ["'self'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
      },
      strictTransportSecurity: config.secureCookies ? 'max-age=31536000; includeSubDomains' : false,
      referrerPolicy: 'same-origin',
      xFrameOptions: 'DENY',
    }),
  );

  helm.use('*', async (c, next) => {
    c.set('ip', clientIp(c, config.trustedProxies));
    c.set('session', null);
    await next();
  });

  helm.get('/healthz', (c) => {
    sqlite.prepare('SELECT 1').get();
    return c.json({ ok: true, version });
  });

  for (const ns of SERVER_NAMESPACES.filter((n) => n !== '/mcp')) {
    helm.use(`${ns}/*`, async (c, next) => {
      // CSRF: browsers always send Origin on state-changing requests. A
      // mismatched Origin means another site is trying to act as the user.
      if (!['GET', 'HEAD', 'OPTIONS'].includes(c.req.method)) {
        const origin = c.req.header('origin');
        if (origin && origin !== config.origin)
          throw new HttpError(403, 'bad_origin', 'Request blocked: cross-site request.');
      }
      c.header('Cache-Control', 'no-store');
      await next();
    });
    helm.use(`${ns}/*`, kit.loadSession);
  }

  helm.route('/auth', kit.routes);

  helm.use('/api/*', kit.requireSession);
  helm.route('/api/security', securityRoutes({ auth, requireReauth: kit.requireReauth }));
  helm.route(
    '/api',
    domainRoutes({
      db,
      sqlite,
      requireReauth: kit.requireReauth,
      attachmentsDir: config.attachmentsDir,
      maxUploadBytes: config.maxUploadBytes,
    }),
  );
  helm.route(
    '/files',
    fileRoutes({
      db,
      sqlite,
      dir: config.attachmentsDir,
      secret: config.secret,
      requireSession: kit.requireSession,
    }),
  );

  // Agents: bearer-token auth, handled inside (no cookies, so no CSRF concern).
  helm.route(
    '/mcp',
    mcpRoutes({
      db,
      sqlite,
      version,
      log,
      attachmentsDir: config.attachmentsDir,
      maxUploadBytes: config.maxUploadBytes,
      secret: config.secret,
      baseUrl: `${config.origin}${base}`,
      rateLimitPerMin: config.tokenRateLimitPerMin,
    }),
  );

  // Reserved server namespaces: never fall through to the SPA.
  for (const ns of SERVER_NAMESPACES) {
    helm.all(`${ns}/*`, (c) => c.json({ error: 'not_found', message: 'Not found.' }, 404));
    helm.all(ns, (c) => c.json({ error: 'not_found', message: 'Not found.' }, 404));
  }

  // PWA manifest: built per request so start_url/scope follow the base path.
  helm.get('/manifest.webmanifest', (c) => {
    const icon = (file: string, size: number, purpose?: string) => ({
      src: `${base}/icons/${file}`,
      sizes: `${size}x${size}`,
      type: 'image/png',
      ...(purpose ? { purpose } : {}),
    });
    return c.body(
      JSON.stringify({
        name: 'Helm',
        short_name: 'Helm',
        description: 'Projects and tickets, for you and your agents.',
        id: `${base}/`,
        start_url: `${base}/`,
        scope: `${base}/`,
        display: 'standalone',
        background_color: '#0f1318',
        theme_color: '#161b22',
        icons: [
          icon('icon-192.png', 192),
          icon('icon-512.png', 512),
          icon('icon-maskable-512.png', 512, 'maskable'),
        ],
      }),
      200,
      { 'Content-Type': 'application/manifest+json', 'Cache-Control': 'public, max-age=3600' },
    );
  });

  helm.get('/*', (c) => {
    const rel = c.req.path.slice(base.length).replace(/^\/+/, '');
    return spa.handle(c, rel);
  });

  const app = new Hono<AppEnv>();
  if (base) {
    // "/helm" → "/helm/" so relative asset URLs resolve against the base.
    app.get(base, (c) => c.redirect(`${base}/`, 308));
    app.route(base, helm);
  } else {
    app.route('/', helm);
  }

  app.onError((err, c) => {
    if (err instanceof HttpError)
      return c.json({ error: err.code, message: err.message, ...err.extra }, err.status);
    if (err instanceof AuthError)
      return c.json({ error: err.code, message: err.message }, AUTH_ERROR_STATUS[err.code]);
    if (err instanceof CoreError)
      return c.json(
        { error: err.kind, message: err.message, hints: err.hints, ...err.extra },
        CORE_ERROR_STATUS[err.kind],
      );
    log.error({ err, path: c.req.path }, 'unhandled error');
    return c.json({ error: 'internal_error', message: 'Something went wrong on the server.' }, 500);
  });

  return Object.assign(app, { auth, kit });
}
