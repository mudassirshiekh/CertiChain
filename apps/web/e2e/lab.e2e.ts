import { expect, test } from '@playwright/test';
import { createHash } from 'node:crypto';
import { expectNoHorizontalOverflow } from './support';

/** The public Blockchain Lab: signed out, no wallet, no writes. */
test('public Blockchain Lab @mobile: simulations work, nothing is written, no overflow', async ({
  page,
}) => {
  const writes: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('/api/') && r.method() !== 'GET') writes.push(`${r.method()} ${r.url()}`);
  });

  // Reachable from the public verification page
  await page.goto('/verify');
  // Small screens keep the global links in the menu
  if ((page.viewportSize()?.width ?? 0) < 1024)
    await page.getByRole('button', { name: 'Open menu' }).click();
  await page.getByRole('link', { name: 'Blockchain Lab' }).click();
  await expect(page).toHaveURL(/\/lab$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Blockchain Lab' })).toBeVisible();
  await expect(page.getByRole('note')).toContainText('Simulation');

  // Real SHA-256 in the browser
  const input = page.getByLabel('Text to fingerprint');
  await input.fill('CertiChain');
  const expected = createHash('sha256').update('CertiChain').digest('hex');
  await expect(page.getByTestId('hash-output')).toHaveText(expected);

  // Tampering is detected
  const tamper = page.getByRole('region', { name: /Tampering simulator/ });
  await expect(tamper.getByText(/Match: the data is exactly/)).toBeVisible();
  await tamper.getByLabel('Grade').fill('Pass');
  await expect(tamper.getByText(/Mismatch: the data was changed/)).toBeVisible();

  // Transaction flow and lifecycle
  const flow = page.getByRole('region', { name: /Transaction flow/ });
  await flow.getByRole('button', { name: 'Next' }).click();
  await expect(flow.getByText(/adds its own signature/)).toBeVisible();
  const life = page.getByRole('region', { name: /Certificate lifecycle/ });
  await life.getByRole('button', { name: 'Create', exact: true }).click();
  await life.getByRole('button', { name: 'Issue', exact: true }).click();
  await life.getByRole('button', { name: 'Verify', exact: true }).click();
  await expect(life.getByText(/Verified: the certificate is registered/)).toBeVisible();

  // Gas fee, exactly
  await expect(page.getByTestId('gas-fee')).toHaveText('0.000155333');
  await page.getByLabel('Gas price (gwei)').fill('2');
  await expect(page.getByTestId('gas-fee')).toHaveText('0.000310666');

  // Live evidence is real or honestly absent (this isolated stack has no Demo Mode)
  await expect(page.getByRole('region', { name: /Live blockchain evidence/ })).toContainText(
    /rather than inventing it|Lifecycle timeline/,
  );
  await expectNoHorizontalOverflow(page);
  expect(writes).toEqual([]);
});
