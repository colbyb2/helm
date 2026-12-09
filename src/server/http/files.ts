import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, mkdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { Hono, type MiddlewareHandler } from 'hono';
import { Ctx, attachmentForDownload, isInlineType, type CoreDeps } from '../core/index.ts';
import { hmac, newId, safeEqual } from '../lib/crypto.ts';
import { HttpError, type AppEnv } from './context.ts';

const MIME = /^[\w.+-]+\/[\w.+-]+$/;

/** A client-supplied MIME type if it's well-formed, else a generic binary type. */
export function safeMime(raw: string | undefined): string {
  const m = (raw ?? '').split(';')[0]!.trim().toLowerCase();
  return MIME.test(m) ? m : 'application/octet-stream';
}

/** Keeps names readable but harmless: no paths, control characters, or giant lengths. */
export function safeFilename(raw: string | undefined): string {
  const name = (raw ?? '')
    .replace(/[\u0000-\u001f\u007f/\\]/g, '_')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 200);
  return name || 'file';
}

/**
 * Streams a request body to a temp file in the attachments dir, hashing as
 * it goes. Nothing is buffered in memory, and the size cap is enforced on
 * the bytes actually received (Content-Length can lie).
 */
export async function receiveUpload(
  body: ReadableStream<Uint8Array> | null,
  dir: string,
  maxBytes: number,
): Promise<{ tempPath: string; size: number; sha256: string }> {
  if (!body) throw new HttpError(400, 'empty_upload', 'The upload was empty.');
  const tmpDir = join(dir, '.tmp');
  mkdirSync(tmpDir, { recursive: true });
  const tempPath = join(tmpDir, newId());
  const hash = createHash('sha256');
  const out = createWriteStream(tempPath);
  let size = 0;
  try {
    for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
      size += chunk.byteLength;
      if (size > maxBytes) {
        throw new HttpError(
          413,
          'too_large',
          `Files can be up to ${Math.round(maxBytes / 1024 / 1024)} MB.`,
        );
      }
      hash.update(chunk);
      if (!out.write(chunk)) await new Promise((r) => out.once('drain', r));
    }
    await new Promise<void>((resolve, reject) =>
      out.end((err?: Error | null) => (err ? reject(err) : resolve())),
    );
  } catch (err) {
    out.destroy();
    rmSync(tempPath, { force: true });
    throw err;
  }
  if (size === 0) {
    rmSync(tempPath, { force: true });
    throw new HttpError(400, 'empty_upload', 'The upload was empty.');
  }
  return { tempPath, size, sha256: hash.digest('hex') };
}

const SIGNED_URL_TTL_MS = 15 * 60_000;
const signature = (secret: string, id: string, exp: number) => hmac(secret, `file:${id}:${exp}`);

/**
 * A short-lived download link for one attachment, for agents that have no
 * session cookie. Anyone holding it can download that file until it expires.
 */
export function signedFileUrl(opts: { secret: string; baseUrl: string; id: string; now?: number }) {
  const expiresAt = (opts.now ?? Date.now()) + SIGNED_URL_TTL_MS;
  const sig = signature(opts.secret, opts.id, expiresAt);
  return {
    url: `${opts.baseUrl}/files/${encodeURIComponent(opts.id)}?exp=${expiresAt}&sig=${sig}`,
    expiresAt,
  };
}

function validSignature(secret: string, id: string, exp?: string, sig?: string) {
  const expiresAt = Number(exp);
  if (!sig || !Number.isFinite(expiresAt) || expiresAt < Date.now()) return false;
  return safeEqual(sig, signature(secret, id, expiresAt));
}

/**
 * GET <base>/files/:id — attachment downloads, with a session or a signed link.
 * Only images and PDFs render inline; anything else (including SVG and
 * HTML) is sent as an octet-stream download with nosniff, so it can never
 * run as part of Helm (the app-wide CSP applies too). Supports Range for
 * large files and PDF viewers.
 */
export function fileRoutes(
  deps: CoreDeps & { dir: string; secret: string; requireSession: MiddlewareHandler<AppEnv> },
) {
  const r = new Hono<AppEnv>();
  r.get('/:id', async (c, next) => {
    // A valid signed link stands in for the session.
    const { exp, sig } = c.req.query();
    if (sig !== undefined || exp !== undefined) {
      if (validSignature(deps.secret, c.req.param('id'), exp, sig)) return next();
      throw new HttpError(403, 'bad_signature', 'This download link is invalid or has expired.');
    }
    return deps.requireSession(c, next);
  });
  r.get('/:id', (c) => {
    const row = attachmentForDownload(Ctx.owner(deps), c.req.param('id'));
    const path = join(deps.dir, row.storagePath);
    let total: number;
    try {
      total = statSync(path).size;
    } catch {
      throw new HttpError(404, 'not_found', 'The file for this attachment is missing.');
    }

    const inline = isInlineType(row.mime);
    const encoded = encodeURIComponent(row.filename);
    c.header('Content-Type', inline ? row.mime : 'application/octet-stream');
    c.header(
      'Content-Disposition',
      `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encoded}`,
    );
    c.header('X-Content-Type-Options', 'nosniff');
    // An id's bytes never change.
    c.header('Cache-Control', 'private, max-age=31536000, immutable');
    c.header('Accept-Ranges', 'bytes');
    c.header('ETag', `"${row.sha256}"`);

    let start = 0;
    let end = total - 1;
    const range = c.req.header('range');
    if (range) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
      if (!m || (!m[1] && !m[2])) throw new HttpError(416, 'bad_range', 'Invalid range.');
      if (m[1]) {
        start = Number(m[1]);
        end = m[2] ? Math.min(Number(m[2]), total - 1) : total - 1;
      } else {
        start = Math.max(total - Number(m[2]), 0); // suffix: last N bytes
      }
      if (start > end || start >= total) {
        c.header('Content-Range', `bytes */${total}`);
        throw new HttpError(416, 'bad_range', 'Range not satisfiable.');
      }
      c.status(206);
      c.header('Content-Range', `bytes ${start}-${end}/${total}`);
    }
    c.header('Content-Length', String(end - start + 1));
    const stream = Readable.toWeb(createReadStream(path, { start, end })) as ReadableStream;
    return c.body(stream);
  });
  return r;
}
