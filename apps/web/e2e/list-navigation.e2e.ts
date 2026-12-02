import { expect, test } from '@playwright/test';
import { apiAs, authFile, createCertificate, todayIso, uid } from './support';

test.use({ storageState: authFile('admin') });

test('certificate list @mobile: clicking anywhere on a row, or its link, opens the details', async ({
  page,
}) => {
  const tag = uid(8);
  const api = await apiAs('admin');
  const cert = await createCertificate(api, { title: `Nav ${tag}` });
  await api.dispose();

  await page.goto('/certificates');
  await page.getByPlaceholder('Search name, email, title or ID').fill(tag);
  const row = page.getByRole('row').filter({ hasText: `Nav ${tag}` });
  await expect(row).toHaveCount(1);
  // The row advertises itself as clickable
  await expect(row).toHaveCSS('cursor', 'pointer');

  // 1. Click the status cell (not a link)
  await row.getByRole('cell').last().click();
  await expect(page).toHaveURL(new RegExp(`/certificates/${cert.id}$`));
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

  // 2. Click the accessible link inside the row
  await page.goBack();
  await expect(row).toHaveCount(1);
  await row.getByRole('link').first().click();
  await expect(page).toHaveURL(new RegExp(`/certificates/${cert.id}$`));

  // 3. Keyboard: the link is focusable and Enter opens it
  await page.goBack();
  await row.getByRole('link').first().focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/certificates/${cert.id}$`));
});

test('batch list rows open the batch, and the certificate page shows its verified timeline', async ({
  page,
}) => {
  const tag = uid(8);
  const api = await apiAs('admin');
  const csv = [
    'recipient_name,recipient_email,title,issue_date,description,grade,expiry_date,external_ref',
    `Nav Batch ${tag},nav.${tag}@example.com,Nav Batch ${tag},${todayIso()},,,,`,
  ].join('\n');
  const validated = await api.post('/api/batches/validate', {
    multipart: { file: { name: `nav-${tag}.csv`, mimeType: 'text/csv', buffer: Buffer.from(csv) } },
  });
  expect(validated.status(), await validated.text()).toBe(201);
  const batch = (await validated.json()).batch as { id: string };
  const confirmed = await api.post(`/api/batches/${batch.id}/confirm`, { data: {} });
  expect(confirmed.ok(), await confirmed.text()).toBe(true);

  await page.goto('/batches');
  const row = page.getByRole('row').filter({ hasText: `nav-${tag}.csv` });
  await expect(row).toHaveCount(1);
  await expect(row).toHaveCSS('cursor', 'pointer');
  await row.getByRole('cell').last().click();
  await expect(page).toHaveURL(new RegExp(`/batches/${batch.id}$`));

  // The certificate made by the batch: its timeline separates verified on-chain from off-chain events
  await page.goto(`/certificates?search=${tag}`);
  const certRow = page.getByRole('row').filter({ hasText: `Nav Batch ${tag}` });
  await expect(certRow).toHaveCount(1);
  await certRow.getByRole('cell').nth(1).click();
  await expect(page).toHaveURL(/\/certificates\/[0-9a-f-]{36}$/);
  const timeline = page.getByRole('list', { name: 'Certificate lifecycle' });
  await expect(timeline).toContainText('CSV upload validated', { timeout: 30_000 });
  await expect(timeline).toContainText('On-chain · verified', { timeout: 60_000 });
  await expect(timeline).toContainText('Off-chain record');
  await api.dispose();
});
