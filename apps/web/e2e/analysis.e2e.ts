import { expect, test } from '@playwright/test';
import {
  anchoredCertificate,
  apiAs,
  certificatePdf,
  type CreatedCertificate,
  expectNoHorizontalOverflow,
  revokeCertificate,
} from './support';

/**
 * Certificate security analysis in a real browser against the real API, database and local chain.
 * Visitors are signed out; the PDF is hashed in the browser and only its fingerprint is sent.
 */
let valid: CreatedCertificate;
let validPdf: Buffer;
let revoked: CreatedCertificate;

test.beforeAll(async () => {
  const api = await apiAs('admin');
  valid = await anchoredCertificate(api);
  validPdf = await certificatePdf(api, valid.id);
  revoked = await anchoredCertificate(api);
  await revokeCertificate(api, revoked.id);
  await api.dispose();
});

test('ID only: registered, but the PDF is explicitly not checked', async ({ page }) => {
  await page.goto(`/verify/${valid.code}`);
  await page.getByRole('button', { name: 'Run security analysis' }).click();
  const panel = page.getByRole('region', { name: 'Security analysis' });
  await expect(panel.getByText('Registered, PDF not checked').first()).toBeVisible();
  await expect(panel.getByText('Original', { exact: true })).toHaveCount(0);
  await expect(panel.getByRole('list', { name: 'Security checks' })).toContainText('Not checked');
  await expectNoHorizontalOverflow(page);
});

test('PDF upload: original, then modified; the file itself is never uploaded', async ({ page }) => {
  const sent: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('/api/public/verify/analysis')) sent.push(r.url());
    // A PDF body must never be posted anywhere
    expect(r.postDataBuffer()?.includes(Buffer.from('%PDF')) ?? false).toBe(false);
  });
  await page.goto(`/verify/${valid.code}`);
  await page.getByRole('tab', { name: 'PDF file' }).click();
  await page
    .getByLabel('Choose certificate PDF')
    .setInputFiles({ name: 'c.pdf', mimeType: 'application/pdf', buffer: validPdf });
  await page.getByRole('button', { name: 'Run security analysis' }).last().click();
  await expect(page.getByText('Original, unmodified certificate')).toBeVisible();

  const tampered = Buffer.from(validPdf);
  tampered[tampered.length - 32] = tampered[tampered.length - 32]! ^ 0xff;
  await page
    .getByLabel('Choose certificate PDF')
    .setInputFiles({ name: 'c.pdf', mimeType: 'application/pdf', buffer: tampered });
  await page.getByRole('button', { name: 'Run security analysis' }).last().click();
  await expect(page.getByText('This PDF does not match the registered original')).toHaveCount(2);
  expect(sent.length).toBeGreaterThan(0);
  expect(sent.every((u) => /fileHash=0x[0-9a-f]{64}/.test(u))).toBe(true);
});

test('revoked certificate, downloadable report and an anonymous report', async ({ page }) => {
  await page.goto(`/verify/${revoked.code}`);
  await page.getByRole('button', { name: 'Run security analysis' }).click();
  await expect(page.getByText('This certificate has been revoked').last()).toBeVisible();

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download report' }).click(),
  ]);
  expect(download.suggestedFilename()).toContain(revoked.code);

  await page.getByRole('button', { name: 'Report this certificate' }).click();
  await page.getByLabel('What looks wrong?').selectOption('UNEXPECTED_CERTIFICATE');
  await page.getByRole('button', { name: 'Send report' }).click();
  await expect(page.getByText(/recorded without any personal details/)).toBeVisible();
});

test('unknown ID is unknown, never called fraud', async ({ page }) => {
  await page.goto('/verify/CC-AAAA-AAAA-AAAA-AAAA');
  // The page itself says nothing was found; the analysis panel is offered only for known records
  await expect(page.getByText(/Registered and not revoked/)).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Security analysis' })).toHaveCount(0);
});
