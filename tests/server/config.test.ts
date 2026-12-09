import { describe, expect, it } from 'vitest';
import { loadConfig, normalizeBasePath } from '../../src/server/config.ts';
import { tempDir } from '../helpers.ts';

describe('normalizeBasePath', () => {
  it.each([
    ['/', ''],
    ['', ''],
    ['/helm', '/helm'],
    ['/helm/', '/helm'],
    ['/a/b//', '/a/b'],
  ])('%s → %s', (input, expected) => {
    expect(normalizeBasePath(input)).toBe(expected);
  });
});

describe('loadConfig', () => {
  it('derives base path, origin, RP ID and cookie path from the public URL', () => {
    const c = loadConfig({
      HELM_PUBLIC_URL: 'https://admin.colbybrown.net/helm/',
      HELM_DATA_DIR: tempDir(),
    });
    expect(c.basePath).toBe('/helm');
    expect(c.origin).toBe('https://admin.colbybrown.net');
    expect(c.rpId).toBe('admin.colbybrown.net');
    expect(c.cookiePath).toBe('/helm');
    expect(c.secureCookies).toBe(true);
  });

  it('lets the cookie path be widened to cover sibling apps', () => {
    const c = loadConfig({
      HELM_PUBLIC_URL: 'https://admin.colbybrown.net/helm',
      HELM_COOKIE_PATH: '/',
      HELM_DATA_DIR: tempDir(),
    });
    expect(c.cookiePath).toBe('/');
  });

  it('uses "/" as the cookie path when mounted at root', () => {
    const c = loadConfig({ HELM_PUBLIC_URL: 'http://localhost:3100', HELM_DATA_DIR: tempDir() });
    expect(c.basePath).toBe('');
    expect(c.cookiePath).toBe('/');
    expect(c.secureCookies).toBe(false);
  });

  it('generates a stable secret per data dir', () => {
    const dir = tempDir();
    const a = loadConfig({ HELM_PUBLIC_URL: 'http://localhost', HELM_DATA_DIR: dir });
    const b = loadConfig({ HELM_PUBLIC_URL: 'http://localhost', HELM_DATA_DIR: dir });
    expect(a.secret).toHaveLength(43);
    expect(a.secret).toBe(b.secret);
  });

  it('fails with a readable message when required config is missing', () => {
    expect(() => loadConfig({})).toThrow(/HELM_PUBLIC_URL/);
  });
});
