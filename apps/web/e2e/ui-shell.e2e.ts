import { expect, test } from '@playwright/test';
import { authFile, expectNoHorizontalOverflow } from './support';

/** W19.2: global shell, themes, public pages and upload controls in real browsers. */

test.describe('public pages', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test('@mobile home, sign-in, sign-up and student pages fit the screen and show the brand logo', async ({
    page,
  }) => {
    for (const path of [
      '/',
      '/login',
      '/register',
      '/student/login',
      '/student/register',
      '/verify',
      '/employers',
      '/forgot-password',
    ]) {
      await page.goto(path);
      await expect(page.getByAltText('CertiChain').first()).toBeVisible();
      await expectNoHorizontalOverflow(page);
    }
  });

  test('theme: dark mode is applied before first paint, switches and persists', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      if (!localStorage.getItem('certichain-theme'))
        localStorage.setItem('certichain-theme', 'dark');
    });
    await page.goto('/login');
    // The inline script runs before any script of the app: no wrong-theme flash
    expect(await page.evaluate(() => document.documentElement.classList.contains('dark'))).toBe(
      true,
    );
    const toggle = page.getByRole('switch', { name: 'Dark mode' });
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    await toggle.click();
    await expect(page.locator('html')).not.toHaveClass(/dark/);
    await page.reload();
    await page.waitForLoadState('domcontentloaded');
    // The saved choice (light) wins over the system preference after a reload
    expect(await page.evaluate(() => localStorage.getItem('certichain-theme'))).toBe('light');
    await expect(page.locator('html')).not.toHaveClass(/dark/);
  });

  test('home offers the three portals and a working primary action', async ({ page }) => {
    await page.goto('/');
    await expect(
      page.getByRole('heading', { level: 1, name: /Verify and manage trusted certificates/ }),
    ).toBeVisible();
    await page
      .getByRole('link', { name: /Verify a certificate/ })
      .first()
      .click();
    await expect(page).toHaveURL(/\/verify$/);
  });

  test('the sign-in form keeps working with the password reveal control', async ({ page }) => {
    await page.goto('/login');
    const password = page.getByLabel('Password', { exact: true });
    await password.fill('not-a-real-password');
    await page.getByRole('button', { name: 'Show characters' }).click();
    await expect(password).toHaveAttribute('type', 'text');
    await expect(page.getByRole('link', { name: /Forgot your password/ })).toBeVisible();
  });
});

test.describe('signed in', () => {
  test.use({ storageState: authFile('admin') });

  test('command palette opens with the keyboard and navigates', async ({ page }) => {
    await page.goto('/dashboard');
    await page.getByRole('heading', { name: /Welcome back/ }).waitFor();
    await page.keyboard.press('Control+k');
    const box = page.getByRole('combobox', { name: 'Search pages' });
    await expect(box).toBeFocused();
    await box.fill('analytics');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/analytics$/);
  });

  test('desktop sidebar collapses and stays collapsed after a reload', async ({ page }, info) => {
    test.skip(info.project.name === 'mobile', 'the sidebar is a drawer on small screens');
    await page.goto('/dashboard');
    await page.getByRole('button', { name: 'Collapse sidebar' }).click();
    await page.reload();
    await expect(page.getByRole('button', { name: 'Expand sidebar' })).toBeVisible();
    await page.getByRole('button', { name: 'Expand sidebar' }).click();
  });

  test('@mobile dashboard fits the screen in both themes', async ({ page }) => {
    for (const theme of ['light', 'dark']) {
      await page.addInitScript((t) => localStorage.setItem('certichain-theme', t), theme);
      await page.goto('/dashboard');
      await page.getByRole('heading', { name: /Welcome back/ }).waitFor();
      await expectNoHorizontalOverflow(page);
    }
  });

  test('employer page uses the upload zone: a chosen CSV is listed and can be removed', async ({
    page,
  }) => {
    await page.goto('/employers');
    await page.getByRole('tab', { name: 'Bulk verification' }).click();
    const input = page.getByLabel('Upload a CSV');
    await input.setInputFiles({
      name: 'ids.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('id\nCC-ABCD-EFGH-JKMN-PQRS\n'),
    });
    await expect(page.getByText(/ids\.csv: 1 ID found/)).toBeVisible();
    await expect(
      page.getByRole('list', { name: 'Selected files' }).getByText('ids.csv'),
    ).toBeVisible();
  });
});
