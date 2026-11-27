import { defineConfig, devices } from '@playwright/test';
import { E2E } from './e2e/config';

const CI = !!process.env.CI;

/**
 * Browser E2E suite. `npm run test:e2e` starts an isolated stack (e2e/stack.ts): its own
 * database, local chain, API and web app. See e2e/README.md.
 */
export default defineConfig({
  testDir: './e2e',
  outputDir: './test-results',
  fullyParallel: true,
  workers: CI ? 2 : 3,
  retries: CI ? 1 : 0,
  forbidOnly: CI,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: CI ? [['list'], ['html', { open: 'never' }]] : [['list']],
  globalTeardown: './e2e/global-teardown.ts',
  use: {
    baseURL: E2E.webUrl,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'setup', testMatch: /auth\.setup\.ts$/ },
    {
      name: 'desktop',
      testMatch: /\.e2e\.ts$/,
      grepInvert: /@mobile-only/,
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
    },
    {
      // Responsive coverage: only tests tagged @mobile (or @mobile-only)
      name: 'mobile',
      testMatch: /\.e2e\.ts$/,
      grep: /@mobile/,
      dependencies: ['setup'],
      use: { ...devices['Pixel 7'] },
    },
  ],
  webServer: {
    command: 'node --import tsx e2e/stack.ts',
    url: E2E.webUrl,
    timeout: 240_000,
    // Always a fresh, isolated stack; fails clearly if a port is taken.
    reuseExistingServer: false,
    stdout: 'pipe',
    stderr: 'pipe',
    gracefulShutdown: { signal: 'SIGTERM', timeout: 5_000 },
  },
});
