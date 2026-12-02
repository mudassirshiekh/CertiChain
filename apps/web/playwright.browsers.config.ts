import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

/**
 * Cross-engine wallet regression (simulated wallets, see e2e/wallet-browsers.e2e.ts):
 * Firefox, WebKit (Safari engine), Microsoft Edge, and iPhone / Pixel emulation.
 * One-time setup: `npx playwright install firefox webkit` (Edge uses the installed browser).
 * Run: `npm run test:e2e:browsers`.
 */
const match = /wallet-browsers\.e2e\.ts$/;

export default defineConfig({
  ...base,
  projects: [
    { name: 'warmup', testMatch: /warmup.setup.ts$/, use: { ...devices['Desktop Chrome'] } },
    {
      name: 'chromium',
      testMatch: match,
      dependencies: ['warmup'],
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'edge',
      testMatch: match,
      dependencies: ['warmup'],
      use: { ...devices['Desktop Edge'], channel: 'msedge' },
    },
    {
      name: 'firefox',
      testMatch: match,
      dependencies: ['warmup'],
      use: { ...devices['Desktop Firefox'] },
    },
    {
      name: 'webkit',
      testMatch: match,
      dependencies: ['warmup'],
      use: { ...devices['Desktop Safari'] },
    },
    {
      name: 'mobile-safari',
      testMatch: match,
      dependencies: ['warmup'],
      use: { ...devices['iPhone 14'] },
    },
    {
      name: 'mobile-chrome',
      testMatch: match,
      dependencies: ['warmup'],
      use: { ...devices['Pixel 7'] },
    },
  ],
});
