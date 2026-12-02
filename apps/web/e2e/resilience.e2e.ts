import { expect, type Page, test } from '@playwright/test';
import { E2E } from './config';

/** What visitors get while the API is waking up or broken. Delays and errors are injected in the browser. */
const isSession = (url: URL) => url.pathname === '/api/auth/me';

/** Every API request stays unanswered. */
const silentApi = (page: Page) => page.route('**/api/**', () => {});

test('public pages appear while the server is silent @mobile', async ({ page }) => {
  await silentApi(page);
  const pages = [
    ['/', page.getByRole('heading', { level: 1 })],
    ['/login', page.getByLabel('Password', { exact: true })],
    ['/register', page.getByLabel('Institution name')],
    ['/student/login', page.getByLabel('Password', { exact: true })],
    ['/verify', page.getByRole('heading', { name: 'Verify a certificate' })],
  ] as const;
  for (const [path, content] of pages) {
    await page.goto(path);
    await expect(content, path).toBeVisible();
  }
  await expect(page.getByRole('status', { name: 'Server status' })).toContainText(
    'Starting the CertiChain server',
    { timeout: 15_000 },
  );
});

test('sign-in works after the server takes 35 seconds to answer', async ({ page }) => {
  test.setTimeout(120_000);
  const woken = Date.now() + 35_000;
  await page.route('**/api/**', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, woken - Date.now())));
    await route.continue().catch(() => {}); // the page may have moved on
  });
  await page.goto('/login');
  await page.getByLabel('Email').fill(E2E.users.admin);
  await page.getByLabel('Password', { exact: true }).fill(E2E.password);
  expect(Date.now()).toBeLessThan(woken); // the form was usable long before the server was
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByText(/The server may be waking up/)).toBeVisible({ timeout: 10_000 });
  await expect(page).toHaveURL(/\/dashboard$/, { timeout: 60_000 });
});

for (const status of [502, 503]) {
  test(`${status} errors leave public pages usable without a request loop`, async ({ page }) => {
    let sessionRequests = 0;
    await page.route('**/api/**', (route) => {
      if (isSession(new URL(route.request().url()))) sessionRequests++;
      return route.fulfill({ status, contentType: 'text/html', body: 'unavailable' });
    });
    for (const path of ['/', '/login']) {
      sessionRequests = 0;
      await page.goto(path);
      await expect(page.getByRole('link', { name: 'CertiChain home' })).toBeVisible();
      await expect(page.getByRole('status', { name: 'Server status' })).toBeVisible();
      await page.waitForTimeout(8_000);
      // first attempt, then retries after 2 and 4 seconds (the next one is due at 14 seconds)
      expect(sessionRequests, path).toBeLessThanOrEqual(3);
      await expect(page.getByRole('status', { name: 'Loading' })).toHaveCount(0);
    }
  });
}

test('protected pages show nothing until the server confirms the session @mobile', async ({
  page,
}) => {
  const protectedRequests: string[] = [];
  await page.route('**/api/**', (route) => {
    const url = new URL(route.request().url());
    if (!isSession(url)) protectedRequests.push(url.pathname);
  });
  await page.goto('/certificates');
  await expect(page.getByRole('status', { name: 'Server status' })).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.getByRole('heading', { name: 'Certificates' })).toHaveCount(0);
  await expect(page.getByRole('navigation')).toHaveCount(0);
  expect(protectedRequests).toEqual([]);
  await expect(page).toHaveURL(/\/certificates$/);
});

test('initial public pages load no signed-in or on-demand code', async ({ page }) => {
  test.skip(!process.env.E2E_WEB_BUILD, 'chunk names exist only in the production build');
  const heavy: string[] = [];
  const failures: string[] = [];
  let scripts = 0;
  const reading: Promise<void>[] = [];
  // Recognised by content, because bundlers name shared files freely
  const markers = {
    charts: 'recharts-wrapper',
    pdf: 'GlobalWorkerOptions',
    mobile: 'wallet_createSession',
  };
  page.on('response', (response) => {
    // 304 revalidations have no body; every file arrived in full (200) the first time
    if (response.request().resourceType() !== 'script' || response.status() !== 200) return;
    scripts++;
    reading.push(
      response.text().then((code) => {
        for (const [name, marker] of Object.entries(markers)) {
          if (code.includes(marker)) heavy.push(`${name}: ${response.url()}`);
        }
      }),
    );
  });
  page.on('requestfailed', (r) => r.resourceType() === 'script' && failures.push(r.url()));
  page.on('pageerror', (e) => failures.push(e.message));
  for (const path of ['/', '/login', '/register', '/verify']) {
    await page.goto(path);
    await page.waitForLoadState('networkidle');
    await Promise.all(reading);
  }
  expect(scripts).toBeGreaterThan(0);
  expect(heavy).toEqual([]);
  expect(failures).toEqual([]);
});

test('the MetaMask app route loads its code on demand without chunk errors', async ({
  page,
  context,
}) => {
  // Nothing leaves this machine: MetaMask's relay and any other outside address is blocked
  await context.route(
    (url) => !['localhost', '127.0.0.1'].includes(url.hostname),
    (route) => route.abort(),
  );
  await context.routeWebSocket(
    (url) => !['localhost', '127.0.0.1'].includes(url.hostname),
    (socket) => socket.close(),
  );
  const failures: string[] = [];
  page.on('pageerror', (e) => failures.push(e.message));
  page.on('console', (m) => {
    if (/dynamically imported module|is not a function|is not defined/i.test(m.text()))
      failures.push(m.text());
  });
  const scripts: string[] = [];
  page.on('request', (r) => r.resourceType() === 'script' && scripts.push(r.url()));
  await page.goto('/login');
  const connect = page.getByRole('button', { name: 'Connect with the MetaMask app' });
  await expect(connect).toBeEnabled({ timeout: 20_000 });
  const before = scripts.length;
  await connect.click();
  await expect.poll(() => scripts.length, { timeout: 30_000 }).toBeGreaterThan(before);
  await page.waitForTimeout(6_000);
  expect(failures).toEqual([]);
  await expect(page.getByRole('alert').filter({ hasText: 'couldn’t be loaded' })).toHaveCount(0);
});
