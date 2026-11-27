import { expect, test } from '@playwright/test';
import { E2E } from './config';
import { authFile } from './support';

test.describe('signed out', () => {
  test('protected page redirects to login and returns after sign-in', async ({ page }) => {
    await page.goto('/certificates?status=ISSUED');
    await expect(page).toHaveURL(/\/login\?next=/);

    await page.getByLabel('Email').fill(E2E.users.admin);
    await page.getByLabel('Password').fill(E2E.password);
    await page.getByRole('button', { name: 'Sign in' }).click();

    await expect(page).toHaveURL(/\/certificates\?status=ISSUED$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Certificates' })).toBeVisible();
  });

  test('login form validates input and reports wrong credentials', async ({ page }) => {
    await page.goto('/login');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByLabel('Email')).toHaveAttribute('aria-invalid', 'true');

    await page.getByLabel('Email').fill(E2E.users.admin);
    await page.getByLabel('Password').fill('not-the-right-password');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(page).toHaveURL(/\/login$/);
  });

  test('sign out ends the session', async ({ page }) => {
    // Own session, so the shared saved sessions stay valid for other tests
    await page.goto('/login');
    await page.getByLabel('Email').fill(E2E.users.admin);
    await page.getByLabel('Password').fill(E2E.password);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/dashboard$/);

    await page.getByRole('button', { name: /Dana Admin/ }).click();
    await page.getByRole('menuitem', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/login/);

    await page.goto('/dashboard');
    await expect(page).toHaveURL(/\/login\?next=/);
  });
});

test.describe('role-aware UI', () => {
  test.use({ storageState: authFile('issuer') });

  test('issuer does not see or reach admin pages', async ({ page }) => {
    await page.goto('/dashboard');
    const nav = page.getByRole('navigation', { name: 'Main' });
    await expect(nav.getByRole('link', { name: 'Certificates' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Team' })).toHaveCount(0);

    await page.goto('/team');
    await expect(
      page.getByRole('heading', { name: 'You don’t have access to this page' }),
    ).toBeVisible();
  });
});
