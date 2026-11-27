import { expect, test as setup } from '@playwright/test';
import { E2E, type E2eRole } from './config';
import { authFile } from './support';

const landing: Record<E2eRole, RegExp> = {
  admin: /\/dashboard$/,
  issuer: /\/dashboard$/,
  platform: /\/admin\/institutions$/,
};

/** Signs each seeded role in once through the real login form and saves the session. */
for (const role of Object.keys(E2E.users) as E2eRole[]) {
  setup(`sign in as ${role}`, async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel('Email').fill(E2E.users[role]);
    await page.getByLabel('Password').fill(E2E.password);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(landing[role]);
    await page.context().storageState({ path: authFile(role) });
  });
}
