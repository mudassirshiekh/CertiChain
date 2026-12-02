import { expect, test } from '@playwright/test';
import { anchoredCertificate, apiAs, authFile, expectNoHorizontalOverflow, uid } from './support';

/** W18: analytics dashboard and off-chain skill badges, through the real stack. */
test.use({ storageState: authFile('admin') });

test('analytics @mobile: totals, charts, fee honesty, CSV export, no overflow', async ({
  page,
}) => {
  const api = await apiAs('admin');
  await anchoredCertificate(api);
  await page.goto('/analytics');
  await expect(page.getByRole('heading', { name: 'Analytics', level: 1 })).toBeVisible();
  await expect(page.getByText('Total issued')).toBeVisible();
  await expect(page.getByText('Issuance trend')).toBeVisible();
  await expect(page.getByText('Blockchain transactions and fees')).toBeVisible();
  await expect(page.getByText(/Nothing here was re-read from the chain/)).toBeVisible();
  await page.getByRole('button', { name: 'All time' }).click();
  await expect(page.getByText('Total issued')).toBeVisible();
  await expectNoHorizontalOverflow(page);

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: /export csv/i }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('certichain-analytics.csv');
  const stream = await file.createReadStream();
  let text = '';
  for await (const chunk of stream) text += chunk.toString();
  expect(text).toContain('section,metric,value');
  expect(text).toContain('totals,total,');
});

test('skill badge: create, award with a linked certificate, verify publicly, download, revoke', async ({
  page,
  browser,
}) => {
  const api = await apiAs('admin');
  const cert = await anchoredCertificate(api);
  const name = `Cloud Security ${uid(5)}`;

  await page.goto('/badges');
  await page
    .getByRole('button', { name: /new badge/i })
    .first()
    .click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Name').fill(name);
  await dialog.getByLabel('Description').fill('Practical cloud security skills.');
  await dialog.getByLabel(/Criteria/).fill('Complete the lab series and pass the assessment.');
  await dialog.getByRole('button', { name: 'Hexagon' }).click();
  await dialog.getByRole('button', { name: 'Create badge' }).click();
  await expect(page.getByRole('heading', { name })).toBeVisible();

  const card = page.getByRole('listitem').filter({ has: page.getByRole('heading', { name }) });
  await card.getByRole('button', { name: /^Award$/ }).click();
  const award = page.getByRole('dialog');
  const recipient = (await (await api.get(`/api/certificates/${cert.id}`)).json()) as {
    recipient: { fullName: string; email: string };
  };
  await award.getByLabel('Search recipients').fill(recipient.recipient.email);
  await award.getByRole('checkbox').first().check();
  const link = award.getByLabel(/Link a certificate/);
  await link.selectOption(
    await link.locator('option', { hasText: cert.code }).getAttribute('value'),
  );
  await award.getByRole('button', { name: /award badge/i }).click();
  await expect(card.getByText('1 awarded')).toBeVisible();

  const badges = (await (await api.get('/api/badges')).json()) as {
    data: { id: string; name: string }[];
  };
  const badge = badges.data.find((b) => b.name === name)!;
  const awards = (await (await api.get(`/api/badges/${badge.id}/awards`)).json()) as {
    data: { id: string; verifyId: string }[];
  };
  const verifyId = awards.data[0]!.verifyId;

  // Anyone can verify it, without signing in; the holder is masked and the evidence is kept apart
  const anon = await browser.newContext();
  const pub = await anon.newPage();
  await pub.goto(`/badges/${verifyId}`);
  await expect(pub.getByRole('heading', { name })).toBeVisible();
  await expect(pub.getByText('Active', { exact: true })).toBeVisible();
  await expect(pub.getByText(/not itself anchored on a blockchain/)).toBeVisible();
  await expect(pub.getByText('Anchored on a blockchain by the issuer.')).toBeVisible();
  await expect(pub.getByText(recipient.recipient.email)).toHaveCount(0);
  await expect(pub.getByText(recipient.recipient.fullName)).toHaveCount(0);
  await expectNoHorizontalOverflow(pub);
  const png = pub.waitForEvent('download');
  await pub.getByRole('button', { name: /download png/i }).click();
  const file = await png;
  expect(file.suggestedFilename()).toBe(`certichain-badge-${verifyId}.png`);
  const stream = await file.createReadStream();
  const chunks: Buffer[] = [];
  for await (const c of stream) chunks.push(Buffer.from(c));
  const bytes = Buffer.concat(chunks);
  expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  expect(bytes.length).toBeGreaterThan(5000);

  // Revoke from the awards list; the public page then says so
  await card.getByRole('button', { name: 'Awards' }).click();
  const list = page.getByRole('dialog');
  await list.getByRole('button', { name: 'Revoke' }).click();
  await list.getByLabel('Reason for revoking').fill('Awarded in error');
  await list.getByRole('button', { name: /confirm revoke/i }).click();
  await expect(list.getByText('Revoked', { exact: true })).toBeVisible();
  await pub.reload();
  await expect(pub.getByText(/This badge is revoked\./)).toBeVisible();
  await anon.close();
});
