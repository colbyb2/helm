import { existsSync, readFileSync } from 'node:fs';
import { extname, join, normalize, sep } from 'node:path';
import type { Context } from 'hono';

const MIME: Record<string, string> = {
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

export interface SpaOptions {
  /** Directory containing the Vite build (index.html + assets/). */
  distDir: string;
  basePath: string;
  version: string;
}

/**
 * Serves the built SPA. Hashed files under assets/ are cached forever;
 * index.html is rendered once at startup with the runtime base path
 * injected, and is never cached by the browser.
 */
export function createSpaHandler(opts: SpaOptions) {
  const indexPath = join(opts.distDir, 'index.html');
  const hasBuild = existsSync(indexPath);
  const indexHtml = hasBuild ? renderIndex(readFileSync(indexPath, 'utf8'), opts) : null;

  return {
    hasBuild,
    /** GET handler for "<base>/*" (after API routes have had their chance). */
    handle(c: Context, relPath: string) {
      if (!indexHtml) {
        return c.text(
          'Helm UI is not built. Run `pnpm build`, or use `pnpm dev` and open the Vite dev server.',
          503,
        );
      }

      // Static file? (only real files with an extension, never directories)
      if (extname(relPath)) {
        const file = safeJoin(opts.distDir, relPath);
        if (file && existsSync(file)) {
          const immutable = relPath.startsWith('assets/');
          return new Response(readFileSync(file), {
            headers: {
              'Content-Type': MIME[extname(file)] ?? 'application/octet-stream',
              'Cache-Control': immutable
                ? 'public, max-age=31536000, immutable'
                : 'public, max-age=3600',
            },
          });
        }
        if (relPath.startsWith('assets/')) return c.notFound();
      }

      // SPA fallback: client-side routing handles the path.
      return c.html(indexHtml, 200, { 'Cache-Control': 'no-cache' });
    },
  };
}

function renderIndex(html: string, opts: SpaOptions): string {
  const config = { basePath: opts.basePath, version: opts.version };
  // JSON in a <script> must not be able to close the tag.
  const json = JSON.stringify(config).replace(/</g, '\\u003c');
  const inject =
    `<base href="${opts.basePath}/">\n` +
    `    <script id="helm-config" type="application/json">${json}</script>`;
  return html.replace('<!--helm:head-->', inject);
}

/** Resolves a request path inside root, refusing traversal. */
function safeJoin(root: string, relPath: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(relPath);
  } catch {
    return null;
  }
  const full = normalize(join(root, decoded));
  return full.startsWith(root + sep) ? full : null;
}
