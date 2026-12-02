import { expect, test } from '@playwright/test';
import { E2E } from './config';
import { PASSWORD_FOR_E2E } from './student-support';
import { apiAs, authFile, createCertificate, uid, waitForAnchored } from './support';

/**
 * Student certificate wallet in real browsers: the institution generates a claim link in its UI, a
 * student registers and claims it, and nobody else can see or reuse anything.
 */
test.use({ storageState: authFile('admin') });

test('claim flow: institution link, student sign-up, single use, isolation', async ({
  page,
  browser,
  request,
}) => {
  const tag = uid(8);
  const email = `stella.${tag}@example.com`;
  const title = `Claim Course ${tag}`;
  const api = await apiAs('admin');
  const cert = await createCertificate(api, { name: `Stella ${tag}`, email, title });
  await waitForAnchored(api, cert.id);
  await api.dispose();

  // 1. The institution admin generates the one-time link from the Recipients page
  await page.goto('/recipients');
  await page.getByPlaceholder(/Search/).fill(email);
  const row = page.getByRole('row').filter({ hasText: email });
  await expect(row).toHaveCount(1);
  await row.getByRole('button', { name: /Actions for/ }).click();
  await page.getByRole('menuitem', { name: 'Claim link' }).click();
  await page.getByRole('button', { name: 'Generate claim link' }).click();
  const claimUrl = (await page.getByTestId('claim-url').textContent())!.trim();
  expect(claimUrl).toMatch(/\/claim\/[A-Za-z0-9_-]{43}$/);
  const claimPath = new URL(claimUrl).pathname;

  // 2. A signed-out student opens the link: sees only a hint, then registers
  const student = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const sp = await student.newPage();
  await sp.goto(claimPath);
  await expect(sp.getByText('Claim your certificates').first()).toBeVisible();
  await expect(sp.getByText(`${email[0]}***@`)).toBeVisible();
  await expect(sp.getByText(email)).toHaveCount(0);
  await sp.getByRole('link', { name: 'Create a student account' }).click();
  await sp.getByLabel('Full name').fill(`Stella ${tag}`);
  await sp.getByLabel('Email').fill(email);
  await sp.getByLabel('Password').fill(PASSWORD_FOR_E2E);
  await sp.getByRole('button', { name: 'Create account' }).click();
  await expect(sp).toHaveURL(new RegExp(`${claimPath}$`));

  // 3a. An unconfirmed mailbox cannot take ownership: the claim is refused until the emailed link is used
  await sp.getByRole('button', { name: 'Claim my certificates' }).click();
  await expect(sp.getByText(/Confirm your email address first/)).toBeVisible();
  await expect(sp.getByRole('button', { name: /send confirmation link/i })).toBeVisible();
  // The SIMULATED mailbox (development transport) holds the link a real inbox would receive
  const mailbox = await request.get(`${E2E.apiUrl}/api/dev/outbox`, { params: { to: email } });
  expect((await mailbox.json()).simulated).toBe(true);
  const mail = ((await mailbox.json()).data as { text: string }[]).find((m) =>
    m.text.includes('/verify-email/'),
  )!;
  const verifyPath = new URL(mail.text.match(/https?:\/\/\S+\/verify-email\/[A-Za-z0-9_-]{43}/)![0])
    .pathname;
  await sp.goto(verifyPath);
  await sp.getByRole('button', { name: /confirm my email address/i }).click();
  await expect(sp.getByText(/is confirmed/)).toBeVisible();

  // 3b. Claim, then see the certificate in the dashboard
  await sp.goto(claimPath);
  await sp.getByRole('button', { name: 'Claim my certificates' }).click();
  await expect(sp.getByText(/Added 1 certificate/)).toBeVisible();
  await sp.getByRole('button', { name: 'View my certificates' }).click();
  await expect(sp).toHaveURL(/\/student$/);
  await expect(sp.getByTestId('stat-Total')).toHaveText('1');
  await sp.getByRole('link', { name: new RegExp(title) }).click();
  await expect(sp.getByRole('heading', { level: 1, name: title })).toBeVisible();
  await expect(sp.getByText('Certificate security analysis')).toBeVisible();
  const detailPath = new URL(sp.url()).pathname;

  // 4. Authorised PDF download
  const [download] = await Promise.all([
    sp.waitForEvent('download'),
    sp.getByRole('button', { name: /Download PDF/ }).click(),
  ]);
  expect(download.suggestedFilename()).toBe(`${cert.code}.pdf`);

  // 5. The link cannot be used again, and a different student cannot see this certificate
  await sp.goto(claimPath);
  await expect(sp.getByText(/already been used/)).toBeVisible();
  const other = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const op = await other.newPage();
  await op.goto('/student/register');
  await op.getByLabel('Full name').fill('Mallory Other');
  await op.getByLabel('Email').fill(`mallory.${tag}@example.com`);
  await op.getByLabel('Password').fill(PASSWORD_FOR_E2E);
  await op.getByRole('button', { name: 'Create account' }).click();
  await expect(op).toHaveURL(/\/student$/);
  await expect(op.getByText('No certificates yet')).toBeVisible();
  await op.goto(detailPath);
  await expect(op.getByText('Certificate not found').first()).toBeVisible();

  // 6. Students never reach the institution app
  await op.goto('/dashboard');
  await expect(op).toHaveURL(/\/student$/);
  await student.close();
  await other.close();
});

test('navigation between student, institution and public pages', async ({ browser }) => {
  const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const p = await ctx.newPage();
  await p.goto('/student/login');
  await expect(p.getByRole('heading', { name: 'Student sign in' })).toBeVisible();
  await p.getByRole('link', { name: 'Institution sign in' }).click();
  await expect(p).toHaveURL(/\/login$/);
  await p.getByRole('link', { name: 'Student sign in' }).click();
  await expect(p).toHaveURL(/\/student\/login$/);
  await p.getByRole('link', { name: 'Verify a certificate' }).click();
  await expect(p).toHaveURL(/\/verify$/);
  await ctx.close();
});
