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

test('customize a built-in template, then delete the copy', async ({ page }) => {
  const name = `Classic ${uid()}`;
  await page.goto('/templates');
  await page.getByRole('button', { name: 'Actions for Classic', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Customize a copy' }).click();

  const dialog = page.getByRole('dialog', { name: 'New template' });
  await expect(dialog.getByLabel('Name', { exact: true })).toHaveValue('Classic (custom)');
  await dialog.getByLabel('Name', { exact: true }).fill('');
  await dialog.getByRole('button', { name: 'Create template' }).click();
  await expect(dialog.getByLabel('Name', { exact: true })).toHaveAttribute('aria-invalid', 'true');

  await dialog.getByLabel('Name', { exact: true }).fill(name);
  await dialog.getByLabel('Heading').fill('Certificate of Completion');
  await dialog.getByRole('button', { name: 'Create template' }).click();
  await expect(dialog).toBeHidden();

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
