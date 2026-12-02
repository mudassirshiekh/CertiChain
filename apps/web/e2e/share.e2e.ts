import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import {
  anchoredCertificate,
  apiAs,
  authFile,
  createCertificate,
  expectNoHorizontalOverflow,
  revokeCertificate,
  uid,
  waitForAnchored,
} from './support';

/** Sharing: local, consent-first, status-aware. Nothing is posted anywhere. */
test.use({ storageState: authFile('admin') });

const isPng = (buf: Buffer) => buf.subarray(0, 8).toString('hex') === '89504e470d0a1a0a';

test('share panel @mobile: consent, link, QR, card, LinkedIn/WhatsApp, local-link warning', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  // External apps are never contacted: their pages are blocked and only the URL is inspected
  const contacted: string[] = [];
  await context.route(/linkedin.com|wa.me/, (r) => {
    contacted.push(r.request().url());
    return r.abort();
  });
  const tag = uid(8);
  const name = `Share Person ${tag}`;
  const api = await apiAs('admin');
  const cert = await createCertificate(api, { name, title: `Share Course ${tag}` });
  await waitForAnchored(api, cert.id);
  await api.dispose();

  await page.goto(`/certificates/${cert.id}`);
  await expect(page.getByText('Share this certificate').first()).toBeVisible();
  // The e2e stack serves localhost, so the panel must say other people cannot open the link
  await expect(page.getByText(/points to a local address/)).toBeVisible();

  // Consent: no personal details until ticked
  const preview = page.getByLabel(/Preview \(you can edit the text\)/);
  await expect(preview).toHaveValue(new RegExp(`Share Course ${tag}`));
  await expect(preview).not.toHaveValue(new RegExp(name));
  await page.getByRole('checkbox', { name: /Include the recipient name/ }).check();
  await expect(preview).toHaveValue(new RegExp(name));
  await page.getByRole('checkbox', { name: /Include the recipient name/ }).uncheck();
  await expect(preview).not.toHaveValue(new RegExp(name));

  // Copy link with a notification
  await page
    .getByRole('group', { name: 'Sharing actions' })
    .getByRole('button', { name: 'Copy verification link' })
    .click();
  await expect(
    page.locator('[data-sonner-toast]').filter({ hasText: 'Verification link copied' }),
  ).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(
    `/verify/${cert.code}`,
  );

  // QR code and achievement card are real PNG files, generated in the browser
  const [qr] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download QR code' }).click(),
  ]);
  expect(isPng(await readFile((await qr.path())!))).toBe(true);
  expect(qr.suggestedFilename()).toBe(`certichain-qr-${cert.code}.png`);
  const [card] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download card (PNG)' }).click(),
  ]);
  const png = await readFile((await card.path())!);
  expect(isPng(png)).toBe(true);
  expect(png.readUInt32BE(16)).toBe(1200); // width
  expect(png.readUInt32BE(20)).toBe(630); // height
  await expect(page.getByRole('img', { name: /Achievement card for/ })).toBeVisible();

  // LinkedIn / WhatsApp only open on click, prefilled from the canonical link
  await page.getByRole('button', { name: 'Add to LinkedIn profile' }).click();
  await expect
    .poll(() => contacted.find((u) => u.includes('linkedin.com/profile/add')))
    .toBeTruthy();
  const li = new URL(contacted.find((u) => u.includes('linkedin.com/profile/add'))!);
  expect(li.pathname).toBe('/profile/add');
  expect(li.searchParams.get('name')).toBe(`Share Course ${tag}`);
  expect(li.searchParams.get('certId')).toBe(cert.code);
  expect(li.searchParams.get('certUrl')).toContain(`/verify/${cert.code}`);
  expect(li.toString()).not.toContain(encodeURIComponent(name));
  await page.getByRole('button', { name: 'Share on WhatsApp' }).click();
  await expect.poll(() => contacted.find((u) => u.includes('wa.me'))).toBeTruthy();
  expect(new URL(contacted.find((u) => u.includes('wa.me'))!).searchParams.get('text')).toContain(
    `/verify/${cert.code}`,
  );

  await expectNoHorizontalOverflow(page);
});

test('a revoked certificate is never promoted', async ({ page }) => {
  const api = await apiAs('admin');
  const cert = await anchoredCertificate(api);
  await revokeCertificate(api, cert.id);
  await api.dispose();
  await page.goto(`/certificates/${cert.id}`);
  await expect(
    page.getByText(/was revoked and is no longer valid, so it cannot be promoted/),
  ).toBeVisible();
  // no personal-information consent controls or editable post preview either
  await expect(page.getByRole('checkbox', { name: /Include the recipient name/ })).toHaveCount(0);
  await expect(page.getByLabel(/Preview/)).toHaveCount(0);
  // social actions stay visible but locked; the achievement card is absent
  for (const n of [/LinkedIn/, /WhatsApp/]) {
    for (const button of await page.getByRole('button', { name: n }).all()) {
      await expect(button).toBeDisabled();
    }
  }
  await expect(page.getByRole('button', { name: /Download card/ })).toHaveCount(0);
  await expect(
    page
      .getByRole('group', { name: 'Sharing actions' })
      .getByRole('button', { name: 'Copy verification link' }),
  ).toBeVisible();
});

test('claim link dialog @mobile: long link and email stay inside the dialog', async ({ page }) => {
  const tag = uid(8);
  const email = `very.long.recipient.address.${tag}.for.overflow.testing@example-institution-domain.edu`;
  const api = await apiAs('admin');
  const cert = await createCertificate(api, { name: `Overflow ${tag}`, email });
  await waitForAnchored(api, cert.id);
  await api.dispose();

  await page.goto('/recipients');
  await page.getByPlaceholder(/Search/).fill(tag);
  const row = page.getByRole('row').filter({ hasText: `Overflow ${tag}` });
  await expect(row).toHaveCount(1);
  await row.getByRole('button', { name: /Actions for/ }).click();
  await page.getByRole('menuitem', { name: 'Claim link' }).click();
  await page.getByRole('button', { name: 'Generate claim link' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByTestId('claim-url')).toBeVisible();
  const fits = await dialog.evaluate((d) => {
    const box = d.getBoundingClientRect();
    const inside = (el: Element) => {
      const r = el.getBoundingClientRect();
      return r.left >= box.left - 1 && r.right <= box.right + 1;
    };
    return {
      noScroll: d.scrollWidth <= d.clientWidth + 1,
      inViewport: box.left >= 0 && box.right <= window.innerWidth + 1,
      url: inside(d.querySelector('[data-testid="claim-url"]')!),
      all: [...d.querySelectorAll('*')].every(inside),
    };
  });
  expect(fits).toEqual({ noScroll: true, inViewport: true, url: true, all: true });
  await expectNoHorizontalOverflow(page);
});
