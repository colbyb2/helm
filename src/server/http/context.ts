import { getConnInfo } from '@hono/node-server/conninfo';
import type { Context } from 'hono';
import type { z } from 'zod';
import type { SessionInfo } from '../auth/sessions.ts';

export interface AppEnv {
  Variables: {
    ip: string;
    session: SessionInfo | null;
  };
}

/** An error with an HTTP status and a stable machine-readable code. */
export class HttpError extends Error {
  status: 400 | 401 | 403 | 404 | 409 | 413 | 416 | 429 | 500;
  code: string;
  extra?: Record<string, unknown>;
  constructor(
    status: HttpError['status'],
    code: string,
    message: string,
    extra?: Record<string, unknown>,
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

/** Parses a JSON body with a Zod schema, or throws a 400 with readable messages. */
export async function parseJson<S extends z.ZodType>(c: Context, schema: S): Promise<z.infer<S>> {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    throw new HttpError(400, 'invalid_json', 'Request body must be JSON.');
  }
  const result = schema.safeParse(body);
  if (!result.success) {
    const message = result.error.issues
      .map((i) => (i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message))
      .join('; ');
    throw new HttpError(400, 'validation_failed', message);
  }
  return result.data;
}

const stripV4Mapped = (ip: string) => (ip.startsWith('::ffff:') ? ip.slice(7) : ip);

/**
 * The real client IP. X-Forwarded-For is only trusted when the direct peer
 * is a configured proxy (Caddy on localhost); we then walk the chain from the
 * right, skipping trusted hops, so a client can't spoof its address.
 */
export function clientIp(c: Context, trustedProxies: string[]): string {
  let remote = 'unknown';
  try {
    remote = stripV4Mapped(getConnInfo(c).remote.address ?? 'unknown');
  } catch {
    // app.request() in tests has no socket
  }
  if (!trustedProxies.includes(remote)) return remote;
  const chain = (c.req.header('x-forwarded-for') ?? '')
    .split(',')
    .map((s) => stripV4Mapped(s.trim()))
    .filter(Boolean);
  for (let i = chain.length - 1; i >= 0; i--) {
    if (!trustedProxies.includes(chain[i]!)) return chain[i]!;
  }
  return remote;
}
