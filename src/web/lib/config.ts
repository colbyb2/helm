export interface HelmConfig {
  /** "" when mounted at root, otherwise e.g. "/helm". */
  basePath: string;
  version: string;
}

/**
 * Runtime config injected by the server into index.html as inert JSON
 * (works with a strict CSP). The Vite dev server has no injection, so it
 * falls back to the root path.
 */
function readConfig(): HelmConfig {
  const el = document.getElementById('helm-config');
  if (el?.textContent) {
    try {
      return JSON.parse(el.textContent) as HelmConfig;
    } catch {
      // fall through to defaults
    }
  }
  return { basePath: '', version: 'dev' };
}

export const config = readConfig();

/** Builds an absolute URL path for a server route, e.g. api('/tickets') → "/helm/api/tickets". */
export const url = (path: string) => `${config.basePath}${path}`;
