import { expect, test, type Browser } from '@playwright/test';
import { E2E } from './config';
import { anchoredCertificate, apiAs, authFile, expectNoHorizontalOverflow, uid } from './support';

/**
 * Real-institution safeguards in a real browser: approval cannot skip email verification, a verified
 * identity changes only through the platform admin, and test-network records say what they are.
 * The platform admin signs in afresh, because these actions need a recent sign-in.
 */
/** New contexts inherit the file's signed-in state unless told otherwise. */
const SIGNED_OUT = { cookies: [], origins: [] };

async function signInPlatform(browser: Browser, baseURL: string, width = 1440) {
  const context = await browser.newContext({
    baseURL,
    viewport: { width, height: 850 },
    storageState: SIGNED_OUT,
  });
  const page = await context.newPage();
  await page.goto('/login');
  await page.getByLabel('Email').fill(E2E.users.platform);
  await page.getByLabel('Password').fill(E2E.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/admin\/institutions$/);
  return { context, page };
}

test.use({ storageState: authFile('admin') });

test('a new institution cannot be approved before its email is verified @mobile', async ({
  browser,
  baseURL,
  viewport,
  playwright,
}) => {
  const tag = uid(8);
  const name = `Onboarding College ${tag}`;
  const anonymous = await playwright.request.newContext({
    baseURL,
    storageState: SIGNED_OUT,
    extraHTTPHeaders: { Origin: E2E.webUrl },
  });
  const registered = await anonymous.post('/api/auth/register', {
    data: {
      institution: { name, contactEmail: `office.${tag}@example.com` },
      admin: { name: 'Nia New', email: `nia.${tag}@example.com`, password: E2E.password },
    },
  });
  expect(registered.status(), await registered.text()).toBe(201);
  await anonymous.dispose();

  const { context, page } = await signInPlatform(browser, baseURL!, viewport!.width);
  await page.getByPlaceholder(/Search name/).fill(name);
  await page.getByRole('button', { name: `Actions for ${name}` }).click();
  await page.getByRole('menuitem', { name: 'Approve' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText(`nia.${tag}@example.com`)).toBeVisible();
  await expect(dialog.getByRole('alert')).toContainText('has not verified their email');
  await expect(dialog.getByRole('button', { name: 'Approve' })).toBeDisabled();
  await expectNoHorizontalOverflow(page);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  await context.close();
});

test('a verified identity is locked for the institution and changed by the platform admin', async ({
  page,
  browser,
  baseURL,
}) => {
  const api = await apiAs('admin');
  const me = (await (await api.get('/api/auth/me')).json()) as {
    institution: { name: string; website: string | null };
  };
  const { name, website } = me.institution;
  const changed = `https://changed-${uid(6)}.example.test`;

  const platform = await signInPlatform(browser, baseURL!);
  const openDialog = async () => {
    await platform.page.getByPlaceholder(/Search name/).fill(name);
    await platform.page.getByRole('button', { name: `Actions for ${name}` }).click();
    await platform.page.getByRole('menuitem', { name: 'Change verified identity' }).click();
    return platform.page.getByRole('dialog');
  };
  const apply = async (value: string) => {
    const dialog = await openDialog();
    await dialog.getByRole('textbox', { name: /Website/ }).fill(value);
    await dialog.getByRole('combobox', { name: 'Verification method' }).click();
    await platform.page.getByRole('option', { name: 'Email from the official domain' }).click();
    await dialog
      .getByRole('textbox', { name: 'What you checked' })
      .fill('Confirmed the new address by email from the registrar.');
    await dialog.getByRole('button', { name: 'Apply change' }).click();
    await expect(dialog).toBeHidden();
  };

  await apply(changed);
  try {
    await page.goto('/settings');
    const field = page.getByRole('textbox', { name: /Website/ });
    await expect(field).toHaveValue(changed);
    await expect(field).toBeDisabled();
    await expect(page.getByText(/were reviewed and are locked/)).toBeVisible();
    const refused = await api.patch('/api/institution', { data: { name: `${name} Renamed` } });
    expect(refused.status()).toBe(409);
  } finally {
    await apply(website ?? '');
    await platform.context.close();
    await api.dispose();
  }
});

test('a certificate on a test network says so on its verification page @mobile', async ({
  page,
}) => {
  const api = await apiAs('admin');
  const cert = await anchoredCertificate(api);
  await page.goto(`/verify/${cert.code}`);
  await expect(page.getByRole('note').filter({ hasText: 'Test network' })).toContainText(
    'not a production credential',
  );
  await expectNoHorizontalOverflow(page);
  await api.dispose();
});
