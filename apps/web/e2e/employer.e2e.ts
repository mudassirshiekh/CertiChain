import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import {
  anchoredCertificate,
  apiAs,
  certificatePdf,
  expectNoHorizontalOverflow,
  revokeCertificate,
} from './support';

/** Employer portal: anonymous, ID/PDF/bulk checks, dashboard, CSV, report, no overflow. */
test.use({ storageState: { cookies: [], origins: [] } });

test('employer portal @mobile: bulk results, filters, CSV, report, details, layout', async ({
  page,
}) => {
  const api = await apiAs('admin');
  const valid = await anchoredCertificate(api);
  const revoked = await anchoredCertificate(api);
  await revokeCertificate(api, revoked.id);
  await api.dispose();
  const unknown = 'CC-AAAA-BBBB-CCCC-DDDD';

  await page.goto('/employers');
  await page.getByRole('tab', { name: 'Bulk verification' }).click();
  await page
    .getByLabel('Paste certificate IDs')
    .fill(`${valid.code}\n${revoked.code}, ${unknown}\n${valid.code}`);
  await expect(page.getByText(/3 IDs and 0 PDFs/)).toBeVisible();
  await page.getByRole('button', { name: 'Verify all' }).click();

  const filter = page.getByRole('group', { name: 'Filter by status' });
  await expect(filter).toBeVisible();
  await expect(filter.getByRole('button', { name: /Valid/ })).toContainText('1');
  await expect(filter.getByRole('button', { name: /Revoked/ })).toContainText('1');
  await expect(filter.getByRole('button', { name: /Unknown/ })).toContainText('1');

  // Filter and search
  await filter.getByRole('button', { name: /Revoked/ }).click();
  await expect(page.getByRole('list', { name: 'Results' }).getByRole('listitem')).toHaveCount(1);
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await page.getByLabel('Search results').fill(unknown.slice(0, 9));
  await expect(page.getByRole('list', { name: 'Results' }).getByRole('listitem')).toHaveCount(1);
  await page.getByRole('button', { name: 'Clear filters' }).click();

  // Details reuse the existing analysis and timeline
  await page
    .getByRole('list', { name: 'Results' })
    .getByRole('button', { name: new RegExp(valid.code) })
    .click();
  await expect(page.getByText('Registered and not revoked').first()).toBeVisible();
  await expect(page.getByRole('heading', { name: /Lifecycle timeline/ })).toBeVisible();
  await expectNoHorizontalOverflow(page);

  // CSV download
  const [csv] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /Download CSV/ }).click(),
  ]);
  const text = await readFile((await csv.path())!, 'utf8');
  expect(text).toContain(valid.code);
  expect(text).toContain('Revoked');
  expect(text).toMatch(/not a legal determination/i);

  // Printable report exists with limitations and a timestamp (visible only when printing)
  await page.emulateMedia({ media: 'print' });
  const report = page.getByRole('region', { name: 'Printable report' });
  await expect(report).toBeVisible();
  await expect(report).toContainText('Limitations');
  await expect(report).toContainText(revoked.code);
  await expect(page.getByRole('region', { name: 'Verification results' })).toBeHidden();
  await page.emulateMedia({ media: 'screen' });
});

test('employer portal: a PDF is fingerprinted locally and never uploaded', async ({ page }) => {
  const api = await apiAs('admin');
  const cert = await anchoredCertificate(api);
  const pdf = await certificatePdf(api, cert.id);
  await api.dispose();

  const posted: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST') posted.push(r.postData() ?? '');
  });
  await page.goto('/employers');
  await page.getByLabel('Certificate ID').fill(cert.code);
  await page.getByLabel(/Certificate PDF/).setInputFiles({
    name: 'diploma.pdf',
    mimeType: 'application/pdf',
    buffer: pdf,
  });
  await page.getByRole('button', { name: /^Verify$/ }).click();
  await expect(page.getByRole('group', { name: 'Filter by status' })).toBeVisible();
  await page.getByRole('list', { name: 'Results' }).getByRole('button').first().click();
  await expect(page.getByText('Original, unmodified certificate').first()).toBeVisible();

  const body = posted.find((b) => b.includes('fileHash')) ?? '';
  expect(body).toMatch(/"fileHash":"0x[0-9a-f]{64}"/);
  expect(body).not.toContain('%PDF');
  expect(body.length).toBeLessThan(2000);
});
