import { type APIRequestContext, expect, type Locator, type Page, request } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { E2E, type E2eRole } from './config';

export const authFile = (role: E2eRole) =>
  fileURLToPath(new URL(`./.auth/${role}.json`, import.meta.url));

/** Letters only, so it is valid inside person names as well as titles and emails. */
export function uid(length = 6) {
  const letters = 'abcdefghjkmnpqrstuvwxyz';
  return Array.from(randomBytes(length), (b) => letters[b % letters.length]).join('');
}

export const todayIso = () => new Date().toISOString().slice(0, 10);

/**
 * API client sharing a role's browser session. Used only to create background data quickly;
 * the flow under test is always driven through the UI. Sends the Origin the API's CSRF check requires.
 */
export async function apiAs(role: E2eRole): Promise<APIRequestContext> {
  return request.newContext({
    baseURL: E2E.webUrl,
    storageState: authFile(role),
    extraHTTPHeaders: { Origin: E2E.webUrl },
  });
}

export interface CreatedCertificate {
  id: string;
  code: string;
}

export async function createCertificate(
  api: APIRequestContext,
  data: { name?: string; email?: string; title?: string } = {},
): Promise<CreatedCertificate> {
  const tag = uid();
  const res = await api.post('/api/certificates', {
    data: {
      recipient: {
        fullName: data.name ?? `Ada Tester ${tag}`,
        email: data.email ?? `ada.${tag}@example.com`,
      },
      title: data.title ?? `Applied Cryptography ${tag}`,
      issueDate: todayIso(),
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  const body = (await res.json()) as CreatedCertificate;
  return { id: body.id, code: body.code };
}

async function getCertificate(api: APIRequestContext, id: string) {
  const res = await api.get(`/api/certificates/${id}`);
  expect(res.ok()).toBe(true);
  return (await res.json()) as {
    status: string;
    revocation: { confirmedAt: string | null } | null;
  };
}

/** Waits for the real anchoring worker to confirm the certificate on the local chain. */
export async function waitForAnchored(api: APIRequestContext, id: string) {
  await expect
    .poll(async () => (await getCertificate(api, id)).status, { timeout: 30_000 })
    .toBe('ISSUED');
}

export async function revokeCertificate(api: APIRequestContext, id: string) {
  const res = await api.post(`/api/certificates/${id}/revoke`, {
    data: { reason: 'Revoked by the E2E suite' },
  });
  expect(res.ok(), await res.text()).toBe(true);
  await expect
    .poll(async () => (await getCertificate(api, id)).revocation?.confirmedAt ?? null, {
      timeout: 30_000,
    })
    .not.toBeNull();
}

/** Anchored certificate, ready for public verification. */
export async function anchoredCertificate(api: APIRequestContext) {
  const cert = await createCertificate(api);
  await waitForAnchored(api, cert.id);
  return cert;
}

export async function certificatePdf(api: APIRequestContext, id: string): Promise<Buffer> {
  const res = await api.get(`/api/certificates/${id}/pdf`);
  expect(res.ok()).toBe(true);
  return res.body();
}

/** Fails if the page scrolls horizontally, naming the widest offending elements. */
export async function expectNoHorizontalOverflow(page: Page) {
  const report = await page.evaluate(() => {
    const doc = document.documentElement;
    const viewport = doc.clientWidth;
    const offenders = [...document.querySelectorAll('body *')]
      .filter((el) => el.getBoundingClientRect().right > viewport + 1)
      .slice(0, 3)
      .map((el) => `<${el.tagName.toLowerCase()} class="${String(el.className).slice(0, 80)}">`);
    return { scrollWidth: doc.scrollWidth, viewport, offenders };
  });
  expect(
    report.scrollWidth,
    `horizontal overflow (${report.scrollWidth}px > ${report.viewport}px): ${report.offenders.join(', ')}`,
  ).toBeLessThanOrEqual(report.viewport);
}

/** Computed style values, used to prove a Radix state is visibly styled (not just set). */
export const computed = (locator: Locator, property: 'backgroundColor' | 'animationName') =>
  locator.evaluate((el, prop) => getComputedStyle(el)[prop], property);
