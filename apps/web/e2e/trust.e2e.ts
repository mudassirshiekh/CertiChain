import { expect, type Page, test } from '@playwright/test';
import { E2E } from './config';
import {
  anchoredCertificate,
  apiAs,
  certificatePdf,
  type CreatedCertificate,
  expectNoHorizontalOverflow,
  revokeCertificate,
} from './support';

/**
 * Fail-closed verification and session isolation in a real browser, against the local chain and
 * API. Outages are injected in the browser; nothing on the server is changed for them.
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

const publicApi = (url: URL) => url.pathname.startsWith('/api/public/verify/');
const chainRpc = (url: URL) => url.port === String(E2E.chainPort);

const backendDown = (page: Page) =>
  page.route(publicApi, (route) =>
    route.fulfill({ status: 502, contentType: 'text/html', body: 'unavailable' }),
  );

/** The real answer, relabelled as the server would answer for a sandbox institution. */
const answerAsDemo = (page: Page) =>
  page.route(publicApi, async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as { certificate?: Record<string, unknown> };
    if (body.certificate) {
      body.certificate = { ...body.certificate, demo: true, institutionStanding: 'DEMO' };
    }
    await route.fulfill({ response, json: body });
  });

async function checkPdf(page: Page, buffer: Buffer) {
  await page.goto('/verify');
  await page.getByRole('tab', { name: 'PDF file' }).click();
  await page
    .getByLabel('Choose certificate PDF')
    .setInputFiles({ name: 'certificate.pdf', mimeType: 'application/pdf', buffer });
}

async function checkId(page: Page, code: string) {
  await page.goto('/verify');
  await page.getByRole('textbox', { name: 'Certificate ID' }).fill(code);
  await page.getByRole('button', { name: 'Verify' }).click();
}

async function expectNothingGenuine(page: Page) {
  await expect(
    page.getByText(/^(Registered and not revoked|Authentic and unmodified)$/),
  ).toHaveCount(0);
  await expect(page.getByText('Verified institution', { exact: true })).toHaveCount(0);
}

const ways = {
  'QR link': (page: Page) => page.goto(`/verify/${valid.code}`),
  'certificate ID': (page: Page) => checkId(page, valid.code),
  'PDF file': (page: Page) => checkPdf(page, validPdf),
};

for (const [name, open] of Object.entries(ways)) {
  test.describe(`verification by ${name}`, () => {
    test('shows an active certificate of an approved institution as genuine', async ({ page }) => {
      await open(page);
      await expect(page.getByText('Verified institution', { exact: true })).toBeVisible();
    });

    test('confirms nothing while the backend is unavailable @mobile', async ({ page }) => {
      await backendDown(page);
      await open(page);
      await expect(page.getByText(/authenticity not confirmed/)).toBeVisible({ timeout: 30_000 });
      await expectNothingGenuine(page);
      await expectNoHorizontalOverflow(page);
    });

    test('never shows a sandbox record as genuine', async ({ page }) => {
      await answerAsDemo(page);
      await open(page);
      await expect(page.getByText('Demo record — not a genuine credential')).toBeVisible();
      await expect(page.getByText(/Demo record: issued by an unverified/)).toBeVisible();
      await expectNothingGenuine(page);
    });

    test('gives no verdict while the blockchain RPC is unavailable', async ({ page }) => {
      await page.route(chainRpc, (route) => route.abort());
      await open(page);
      await expect(page.getByText(/Could not check (right now|this file)/)).toBeVisible({
        timeout: 30_000,
      });
      await expectNothingGenuine(page);
    });
  });
}

test('a revoked certificate stays flagged while the backend is unavailable', async ({ page }) => {
  await backendDown(page);
  await page.goto(`/verify/${revoked.code}`);
  await expect(page.getByText('This certificate has been revoked')).toBeVisible({
    timeout: 30_000,
  });
  await expectNothingGenuine(page);
});

test('a tampered PDF matches nothing while the backend is unavailable', async ({ page }) => {
  const tampered = Buffer.from(validPdf);
  tampered[tampered.length - 32]! ^= 0xff;
  await backendDown(page);
  await checkPdf(page, tampered);
  await expect(page.getByText('This file does not match any registered certificate')).toBeVisible();
  await expectNothingGenuine(page);
});

test.describe('session isolation', () => {
  // Own sessions: signing out must not end the saved sessions other tests rely on
  test.use({ storageState: { cookies: [], origins: [] } });

  async function signIn(page: Page) {
    await page.goto('/login');
    await page.getByLabel('Email').fill(E2E.users.admin);
    await page.getByLabel('Password').fill(E2E.password);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
  }

  async function signOut(page: Page) {
    await page.getByRole('button', { name: /Dana Admin/ }).click();
    await page.getByRole('menuitem', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/login/);
  }

  const certificatesHeading = (page: Page) =>
    page.getByRole('heading', { level: 1, name: 'Certificates' });

  test('signing out closes protected pages in other tabs and in history', async ({
    page,
    context,
  }) => {
    await signIn(page);
    // Moves inside the app, so that Back has a protected page to return to
    await page.getByRole('link', { name: 'Certificates', exact: true }).first().click();
    await expect(certificatesHeading(page)).toBeVisible();
    const other = await context.newPage();
    await other.goto('/certificates');
    await expect(certificatesHeading(other)).toBeVisible();

    await signOut(page);
    await expect(other).toHaveURL(/\/login/);
    await expect(certificatesHeading(other)).toHaveCount(0);

    await page.goBack();
    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toHaveCount(0);
    await expect(certificatesHeading(page)).toHaveCount(0);
  });

  test('a sign-out the server never received is finished after a reload', async ({ page }) => {
    await signIn(page);
    const logout = (url: URL) => url.pathname === '/api/auth/logout';
    await page.route(logout, (route) => route.abort());
    await signOut(page);

    await page.goto('/certificates');
    await expect(page).toHaveURL(/\/login\?next=/);
    await expect(certificatesHeading(page)).toHaveCount(0);

    await page.unroute(logout);
    const ended = page.waitForResponse((r) => logout(new URL(r.url())) && r.status() === 204);
    await page.reload();
    await ended;
    await expect(page).toHaveURL(/\/login/);
    // The server itself no longer accepts the old session
    const status = await page.evaluate(
      async (api) => (await fetch(`${api}/api/auth/me`, { credentials: 'include' })).status,
      '',
    );
    expect(status).toBe(401);
  });

  test('cached pages close when the session can no longer be confirmed', async ({ page }) => {
    await signIn(page);
    await page.goto('/certificates');
    await expect(certificatesHeading(page)).toBeVisible();
    await page.route(
      (url) => url.pathname === '/api/auth/me',
      (route) => route.fulfill({ status: 502, contentType: 'text/html', body: 'unavailable' }),
    );
    // Returning to the tab re-checks the session
    await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')));
    // Closes while retries are still running, long before they give up
    await expect(
      page.getByRole('heading', { name: 'The CertiChain server is starting' }),
    ).toBeVisible({ timeout: 20_000 });
    await expect(certificatesHeading(page)).toHaveCount(0);
  });
});
