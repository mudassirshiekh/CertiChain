import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import {
  apiAs,
  anchoredCertificate,
  authFile,
  createCertificate,
  revokeCertificate,
  uid,
  waitForAnchored,
} from './support';

test.use({ storageState: authFile('admin') });

test('issue a certificate: validation, live anchoring, PDF download', async ({ page }) => {
  const tag = uid();
  await page.goto('/certificates/new');
  await page.getByRole('tab', { name: 'New recipient' }).click();

  await page.getByRole('button', { name: 'Issue certificate' }).click();
  await expect(page.getByLabel('Full name')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByLabel('Title')).toHaveAttribute('aria-invalid', 'true');

  await page.getByLabel('Full name').fill(`Grace Hopper ${tag}`);
  await page.getByLabel('Email').fill(`grace.${tag}@example.com`);
  await page.getByLabel('Title').fill(`Compiler Design ${tag}`);
  await page.getByLabel('Grade').fill('Distinction');
  await page.getByRole('button', { name: 'Issue certificate' }).click();

  await expect(page).toHaveURL(/\/certificates\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(`Grace Hopper ${tag}`);
  // The detail page polls until the real worker confirms the transaction on the local chain
  await expect(page.getByText('Anchored on the blockchain', { exact: true })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText(/^Block \d+$/).first()).toBeVisible();

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download PDF' }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^CC-[A-Z0-9-]{19}\.pdf$/);
  const pdf = await readFile((await download.path())!);
  expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
});

test('revoke a certificate: reason required, confirmed on-chain', async ({ page }) => {
  const api = await apiAs('admin');
  const cert = await anchoredCertificate(api);

  await page.goto(`/certificates/${cert.id}`);
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Revoke certificate' }).click();

  const dialog = page.getByRole('alertdialog', { name: `Revoke ${cert.code}?` });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Revoke certificate' }).click();
  await expect(dialog.getByLabel('Reason')).toHaveAttribute('aria-invalid', 'true');

  await dialog.getByLabel('Reason').fill('Issued in error');
  await dialog.getByRole('button', { name: 'Revoke certificate' }).click();
  await expect(dialog).toBeHidden();

  await expect(page.getByText('Reason: Issued in error')).toBeVisible();
  await expect(page.getByText(/Revocation confirmed on-chain/)).toBeVisible({ timeout: 30_000 });
  await api.dispose();
});

test('list: search, pagination and status filter', async ({ page }) => {
  const api = await apiAs('admin');
  const tag = uid(8);
  const certs = [];
  for (let i = 0; i < 21; i++) certs.push(await createCertificate(api, { title: `Ledger ${tag}` }));
  await waitForAnchored(api, certs[0]!.id);
  await revokeCertificate(api, certs[0]!.id);

  await page.goto('/certificates?page=2');
  await page.getByPlaceholder('Search name, email, title or ID').fill(tag);
  // Searching resets to page 1; 21 matches = a full page of 20 plus one
  await expect(page).toHaveURL(new RegExp(`search=${tag}`));
  await expect(page).not.toHaveURL(/page=2/);
  const rows = page.getByRole('row').filter({ hasText: `Ledger ${tag}` });
  await expect(rows).toHaveCount(20);

  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(page).toHaveURL(/page=2/);
  await expect(rows).toHaveCount(1);

  await page.getByRole('combobox', { name: 'Status' }).click();
  await page.getByRole('option', { name: 'Revoked' }).click();
  await expect(page).toHaveURL(/status=REVOKED/);
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('Revoked');
  await api.dispose();
});
