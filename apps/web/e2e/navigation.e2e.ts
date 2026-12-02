import { expect, test } from '@playwright/test';
import { apiAs, authFile, createCertificate, uid } from './support';

test.use({ storageState: authFile('admin') });

test('dashboard loads live data', { tag: '@mobile' }, async ({ page }) => {
  const api = await apiAs('admin');
  const title = `Dashboard Check ${uid()}`;
  await createCertificate(api, { title });
  await api.dispose();

  await page.goto('/dashboard');
  await expect(page.getByRole('heading', { level: 1, name: 'Welcome back, Dana' })).toBeVisible();
  const total = page.getByRole('link').filter({ hasText: 'Total certificates' });
  await expect(total).toContainText(/\d+/);
  expect(Number((await total.textContent())!.replace(/\D/g, ''))).toBeGreaterThan(0);
  await expect(page.getByText('Certificates by issue date')).toBeVisible();
  await expect(page.getByText('Recent activity')).toBeVisible();
});

test('sidebar navigates between sections', async ({ page }) => {
  await page.goto('/dashboard');
  const nav = page.getByRole('navigation', { name: 'Main' });
  const sections: [string, string, RegExp][] = [
    ['Certificates', 'Certificates', /\/certificates$/],
    ['Bulk issuance', 'Bulk issuance', /\/batches$/],
    ['Recipients', 'Recipients', /\/recipients$/],
    ['Templates', 'Templates', /\/templates$/],
    ['Team', 'Team', /\/team$/],
    ['Activity log', 'Activity log', /\/activity$/],
    ['Settings', 'Settings', /\/settings$/],
    ['Dashboard', 'Welcome back, Dana', /\/dashboard$/],
  ];
  for (const [link, heading, url] of sections) {
    await nav.getByRole('link', { name: link }).click();
    await expect(page).toHaveURL(url);
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
  }
});

test('mobile menu opens, navigates and closes', { tag: '@mobile-only' }, async ({ page }) => {
  await page.goto('/dashboard');
  // The desktop sidebar is hidden on small screens
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeHidden();

  await page.getByRole('button', { name: 'Open menu' }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(page).toHaveURL(/\/dashboard$/);

  await page.getByRole('button', { name: 'Open menu' }).click();
  await sheet.getByRole('link', { name: 'Templates' }).click();
  await expect(page).toHaveURL(/\/templates$/);
  await expect(sheet).toBeHidden();
  await expect(page.getByRole('heading', { level: 1, name: 'Templates' })).toBeVisible();
});
