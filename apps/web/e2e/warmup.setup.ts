import { expect, test } from '@playwright/test';

/**
 * The Vite dev server compiles and pre-bundles on first request, which can take a minute on a cold
 * start. Load the sign-in page once so the browser-matrix tests measure behaviour, not compile time.
 */
test('warm up the dev server', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto('/login');
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible({
    timeout: 150_000,
  });
  await page.goto('/register');
  await expect(page.getByLabel('Institution name')).toBeVisible({ timeout: 60_000 });
});
