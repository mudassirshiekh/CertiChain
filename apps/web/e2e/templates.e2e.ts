import { expect, test } from '@playwright/test';
import { authFile, uid } from './support';

test.use({ storageState: authFile('admin') });

test('preview opens the rendered template PDF', async ({ page }) => {
  await page.goto('/templates');
  await page.getByRole('button', { name: 'Actions for Classic', exact: true }).click();

  const [popup, response] = await Promise.all([
    page.waitForEvent('popup'),
    page.waitForResponse((r) => /\/api\/templates\/[^/]+\/preview$/.test(r.url())),
    page.getByRole('menuitem', { name: 'Preview PDF' }).click(),
  ]);
  // The new tab receives a rendered PDF (headless Chromium has no viewer to display it in)
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toContain('application/pdf');
  expect((await response.body()).subarray(0, 5).toString()).toBe('%PDF-');
  await expect(page.getByText('Could not load the preview')).toHaveCount(0);
  await popup.close();
});

test('customize a built-in template into an editable copy, then delete the copy', async ({
  page,
}) => {
  await page.goto('/templates');
  await page.getByRole('button', { name: 'Actions for Classic', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Customize a copy' }).click();

  // Built-in designs are full designs now: the copy opens straight in the designer
  await expect(page).toHaveURL(/\/templates\/[0-9a-f-]+\/design$/);
  const field = page.getByLabel('Template name');
  const name = `Classic ${uid()}`;
  await field.fill(name);
  await page.getByRole('button', { name: /Save design/ }).click();
  await expect(page.getByText(/All changes saved/).first()).toBeVisible();

  await page.goto('/templates');
  const card = page.getByRole('listitem').filter({ hasText: name });
  await expect(card).toBeVisible();

  await page.getByRole('button', { name: `Actions for ${name}`, exact: true }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await page
    .getByRole('alertdialog', { name: `Delete “${name}”?` })
    .getByRole('button', { name: 'Delete template' })
    .click();
  await expect(card).toHaveCount(0);
});
