import { expect, type Page, test } from '@playwright/test';
import {
  anchoredCertificate,
  apiAs,
  certificatePdf,
  type CreatedCertificate,
  expectNoHorizontalOverflow,
  revokeCertificate,
} from './support';

/**
 * Public verification reads the registry contract directly from the browser (local chain).
 * Visitors are signed out; data is created through the institution API beforehand.
 */
let valid: CreatedCertificate;
let validPdf: Buffer;
let revoked: CreatedCertificate;
let revokedPdf: Buffer;

test.beforeAll(async () => {
  const api = await apiAs('admin');
  valid = await anchoredCertificate(api);
  validPdf = await certificatePdf(api, valid.id);
  revoked = await anchoredCertificate(api);
  revokedPdf = await certificatePdf(api, revoked.id);
  await revokeCertificate(api, revoked.id);
  await api.dispose();
});

async function uploadPdf(page: Page, file: { name: string; mimeType: string; buffer: Buffer }) {
  await page.goto('/verify');
  await page.getByRole('tab', { name: 'PDF file' }).click();
  await page.getByLabel('Choose certificate PDF').setInputFiles(file);
}

test.describe('by certificate ID', () => {
  test('QR link shows a registered, active certificate', { tag: '@mobile' }, async ({ page }) => {
    await page.goto(`/verify/${valid.code}`);
    await expect(page.getByText('Registered and not revoked')).toBeVisible();
    await expect(page.getByText('Active', { exact: true })).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });

  test('typed ID is validated, normalised and checked', async ({ page }) => {
    await page.goto('/verify');
    const input = page.getByRole('textbox', { name: 'Certificate ID' });
    await input.fill('not-a-code');
    await page.getByRole('button', { name: 'Verify' }).click();
    await expect(input).toHaveAttribute('aria-invalid', 'true');

    await input.fill(valid.code.toLowerCase());
    await page.getByRole('button', { name: 'Verify' }).click();
    await expect(page).toHaveURL(new RegExp(`/verify/${valid.code}$`));
    await expect(page.getByText('Registered and not revoked')).toBeVisible();
  });

  test('revoked certificate is flagged', async ({ page }) => {
    await page.goto(`/verify/${revoked.code}`);
    await expect(page.getByText('This certificate has been revoked')).toBeVisible();
  });

  test('unknown ID has no blockchain record', async ({ page }) => {
    await page.goto('/verify/CC-ZZZZ-ZZZZ-ZZZZ-ZZZZ');
    await expect(page.getByText('No blockchain record for this ID')).toBeVisible();
  });
});

test.describe('by PDF file', () => {
  test('original PDF is authentic and unmodified', { tag: '@mobile' }, async ({ page }) => {
    await uploadPdf(page, {
      name: 'certificate.pdf',
      mimeType: 'application/pdf',
      buffer: validPdf,
    });
    await expect(page.getByText('Authentic and unmodified')).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });

  test('tampered PDF does not match any certificate', async ({ page }) => {
    const tampered = Buffer.from(validPdf);
    const at = tampered.length - 32;
    tampered[at] = tampered[at]! ^ 0xff;
    await uploadPdf(page, {
      name: 'certificate.pdf',
      mimeType: 'application/pdf',
      buffer: tampered,
    });
    await expect(
      page.getByText('This file does not match any registered certificate'),
    ).toBeVisible();
  });

  test('authentic PDF of a revoked certificate is flagged', async ({ page }) => {
    await uploadPdf(page, { name: 'revoked.pdf', mimeType: 'application/pdf', buffer: revokedPdf });
    await expect(page.getByText('Authentic file, but the certificate was revoked')).toBeVisible();
  });

  test('non-PDF file is rejected before hashing', async ({ page }) => {
    await uploadPdf(page, {
      name: 'notes.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('not a certificate'),
    });
    await expect(page.getByText('Choose the certificate PDF file.')).toBeVisible();
  });
});
