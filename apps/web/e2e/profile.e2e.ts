import { expect, test } from '@playwright/test';
import { anchoredCertificate, apiAs, authFile, expectNoHorizontalOverflow, uid } from './support';

/**
 * Public institution profile. One institution's published flag is shared state, so this whole flow is
 * a single test (@mobile-only: it runs once, at phone width, and also checks a desktop width).
 */
test.use({ storageState: authFile('admin') });

test('public institution profile @mobile-only: opt-in, privacy, search, links, layout', async ({
  page,
  browser,
  baseURL,
}) => {
  const api = await apiAs('admin');
  await api.patch('/api/institution', { data: { publicProfileEnabled: false } });
  const cert = await anchoredCertificate(api);
  const me = (await (await api.get('/api/auth/me')).json()) as {
    institution: { slug: string; name: string; contactEmail: string };
    user: { email: string };
  };
  const { slug, name } = me.institution;
  const profileUrl = `/institutions/${slug}`;

  // Not public until published, and the verification page links nowhere yet
  const anon = await browser.newContext({ baseURL, viewport: { width: 375, height: 800 } });
  const pub = await anon.newPage();
  await pub.goto(profileUrl);
  await expect(pub.getByText('No public profile here')).toBeVisible();

  // Publish through the UI: needs an explicit confirmation
  await page.goto('/settings');
  const publish = page.getByRole('button', { name: 'Publish public profile' });
  await expect(publish).toBeDisabled();
  const description = `Public about text ${uid(6)}`;
  await page.getByLabel(/^Description/).fill(description);
  await page.getByRole('button', { name: 'Save description' }).click();
  await expect(
    page.locator('[data-sonner-toast]').filter({ hasText: 'Description saved' }),
  ).toBeVisible();
  await page.getByRole('checkbox', { name: /I understand the details above/ }).check();
  await publish.click();
  await expect(page.getByRole('link', { name: /View public profile/ })).toBeVisible();

  // Anyone can now see it, on a phone and on a desktop
  await pub.goto(profileUrl);
  await expect(pub.getByRole('heading', { name })).toBeVisible();
  await expect(pub.getByText(description)).toBeVisible();
  await expect(pub.getByText('Verified institution')).toBeVisible();
  await expect(pub.getByText(/Counted from CertiChain's database/)).toBeVisible();
  await expect(pub.getByText(/Blockchain registry/).first()).toBeVisible();
  await expectNoHorizontalOverflow(pub);
  await pub.setViewportSize({ width: 1280, height: 800 });
  await expectNoHorizontalOverflow(pub);

  // Privacy: no staff or contact details anywhere on the page or in the API payload
  const body = await pub.locator('body').innerText();
  const payload = JSON.stringify(
    await (await anon.request.get(`/api/public/institutions/${slug}`)).json(),
  );
  for (const secret of [me.institution.contactEmail, me.user.email, cert.code]) {
    expect(body).not.toContain(secret);
    expect(payload).not.toContain(secret);
  }

  // Scoped search: this institution's ID matches, an unknown one does not
  await pub.getByLabel('Certificate ID').fill(cert.code);
  await pub.getByRole('button', { name: /Check/ }).click();
  await expect(pub.getByRole('link', { name: /Verify it on the blockchain/ })).toBeVisible();
  await pub.getByLabel('Certificate ID').fill('CC-AAAA-BBBB-CCCC-DDDD');
  await pub.getByRole('button', { name: /Check/ }).click();
  await expect(pub.getByText(/No certificate with this ID was issued by/)).toBeVisible();

  // The verification page links to the profile
  await pub.goto(`/verify/${cert.code}`);
  await pub.getByRole('link', { name }).click();
  await expect(pub).toHaveURL(new RegExp(`${profileUrl}$`));

  // Withdraw: public again returns to "no profile"
  await page.getByRole('button', { name: 'Unpublish' }).click();
  await expect(page.getByRole('button', { name: 'Publish public profile' })).toBeVisible();
  await pub.goto(profileUrl);
  await expect(pub.getByText('No public profile here')).toBeVisible();

  await anon.close();
  await api.dispose();
});
