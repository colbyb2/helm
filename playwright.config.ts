import { defineConfig, devices } from '@playwright/test';

/** E2E runs the real built app at a base path, with a throwaway data dir. */
export const E2E_PORT = 3197;
export const E2E_ENV = {
  HELM_PUBLIC_URL: `http://localhost:${E2E_PORT}/helm`,
  HELM_PORT: String(E2E_PORT),
  HELM_HOST: '127.0.0.1',
  HELM_DATA_DIR: './.e2e-data',
  HELM_LOG_LEVEL: 'warn',
};

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: false,
  workers: 1,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: `http://localhost:${E2E_PORT}`,
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'rm -rf .e2e-data && pnpm build && node src/server/index.ts',
    url: `http://localhost:${E2E_PORT}/helm/healthz`,
    env: E2E_ENV,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
