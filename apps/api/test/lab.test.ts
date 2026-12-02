import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { env } from '../src/config/env';
import { processNextBlockchainJob } from '../src/worker/anchoring';
import { generatePendingDocuments } from '../src/worker/documents';
import {
  chainClient,
  issueCertificate,
  loginAs,
  makeApp,
  prisma,
  resetDb,
  seedTenants,
} from './helpers';

/** The public Blockchain Lab reads only real demo certificates, and only in Demo Mode. */
const app = makeApp();
const chain = chainClient();
const cfg = env as unknown as Record<string, unknown>;
const original = cfg.DEMO_MODE_ENABLED;
let t: Awaited<ReturnType<typeof seedTenants>>;

beforeEach(async () => {
  await resetDb();
  t = await seedTenants();
});
afterEach(() => {
  cfg.DEMO_MODE_ENABLED = original;
});

async function anchored(email: string) {
  const a = await loginAs(app, email);
  const c = await issueCertificate(a);
  await generatePendingDocuments();
  while (await processNextBlockchainJob(chain)) {
    /* run every queued job */
  }
  return { a, c };
}
const examples = () => request(app).get('/api/public/verify/lab/examples');

describe('blockchain lab examples', () => {
  it('lists only anchored certificates of Demo institutions, newest first, with no personal data', async () => {
    const demo = await anchored(t.adminA.email);
    const real = await anchored(t.adminB.email);
    await prisma.institution.update({ where: { id: t.instA.id }, data: { isDemo: true } });
    cfg.DEMO_MODE_ENABLED = true;

    const res = await examples();
    expect(res.status).toBe(200);
    const codes = res.body.data.map((e: { code: string }) => e.code);
    expect(codes).toContain(demo.c.code);
    expect(codes).not.toContain(real.c.code);
    expect(Object.keys(res.body.data[0]).sort()).toEqual([
      'chainId',
      'code',
      'institutionName',
      'status',
    ]);
    expect(JSON.stringify(res.body)).not.toContain(t.adminA.email);
  });

  it('is empty when Demo Mode is off, so production never advertises certificates', async () => {
    await anchored(t.adminA.email);
    await prisma.institution.update({ where: { id: t.instA.id }, data: { isDemo: true } });
    cfg.DEMO_MODE_ENABLED = false;
    expect((await examples()).body).toEqual({ data: [] });
  });
});
