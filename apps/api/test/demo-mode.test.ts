import { certIdHash } from '@certichain/shared';
import { id as keccakLabel, Wallet } from 'ethers';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEMO_CHAIN_IDS, env, envSchema } from '../src/config/env';
import { renderCertificatePdf } from '../src/pdf/render';
import { processNextBlockchainJob } from '../src/worker/anchoring';
import {
  agent,
  chainClient,
  certificateInput,
  isoDate,
  loginAs,
  makeApp,
  PASSWORD,
  prisma,
  resetDb,
  seedTenants,
} from './helpers';

/**
 * Demo Mode: server-controlled sandbox. Off by default; when on, new institutions are approved
 * automatically, flagged `isDemo`, and every record they produce is labelled an unverified test.
 */
const app = makeApp();
const flag = env as { DEMO_MODE_ENABLED: boolean };
let t: Awaited<ReturnType<typeof seedTenants>>;

beforeEach(async () => {
  await resetDb();
  t = await seedTenants();
  flag.DEMO_MODE_ENABLED = false;
});
afterEach(() => {
  flag.DEMO_MODE_ENABLED = false;
});

const registration = (email: string, name = 'Sandbox College') => ({
  institution: { name, contactEmail: `office-${email}` },
  admin: { name: 'Sam Sandbox', email, password: PASSWORD },
});

async function registerPassword(email: string, name?: string) {
  const a = agent(app);
  const res = await a.post('/api/auth/register').send(registration(email, name));
  return { a, res };
}

describe('Demo Mode is off by default (production workflow)', () => {
  it('keeps registration PENDING and blocks issuing until a platform admin approves', async () => {
    const { a, res } = await registerPassword('sam@sandbox.test');
    expect(res.status, res.text).toBe(201);
    expect(res.body.institution).toMatchObject({ status: 'PENDING', isDemo: false });
    const issue = await a.post('/api/certificates').send(certificateInput());
    expect(issue.status).toBe(403);
    expect(issue.body.error.code).toBe('INSTITUTION_NOT_APPROVED');
    expect(await prisma.auditLog.count({ where: { action: 'INSTITUTION_DEMO_APPROVED' } })).toBe(0);
  });

  it('does not expose the demo switch as enabled', async () => {
    expect((await request(app).get('/api/auth/config')).body).toEqual({ demoMode: false });
  });

  it('refuses to start with Demo Mode on a non-test chain, and defaults to off', () => {
    const base = {
      DATABASE_URL: 'postgresql://u:p@localhost:5432/x',
      DEMO_MODE_ENABLED: 'true',
    };
    const bad = envSchema.safeParse({ ...base, CHAIN_ID: '1' });
    expect(bad.success).toBe(false);
    expect(JSON.stringify(bad.error?.issues)).toContain('test chain');
    for (const id of DEMO_CHAIN_IDS) {
      expect(envSchema.safeParse({ ...base, CHAIN_ID: String(id) }).success).toBe(true);
    }
    const parsed = envSchema.parse({ DATABASE_URL: base.DATABASE_URL });
    expect(parsed.DEMO_MODE_ENABLED).toBe(false);
  });
});

describe('Demo Mode enabled (server-side)', () => {
  beforeEach(() => {
    flag.DEMO_MODE_ENABLED = true;
  });

  it('auto-approves a password registration and lets it issue test certificates', async () => {
    const { a, res } = await registerPassword('sam@sandbox.test');
    expect(res.status, res.text).toBe(201);
    expect(res.body.institution).toMatchObject({ status: 'APPROVED', isDemo: true });
    expect(res.body.user.role).toBe('INSTITUTION_ADMIN'); // never a platform admin

    const issued = await a.post('/api/certificates').send(certificateInput());
    expect(issued.status, issued.text).toBe(201);
    const audit = await prisma.auditLog.findFirst({
      where: { action: 'INSTITUTION_DEMO_APPROVED' },
    });
    expect(audit?.metadata).toMatchObject({ automatic: true });
  });

  it('auto-approves a MetaMask registration the same way', async () => {
    const w = new Wallet(keccakLabel('certichain-demo-wallet'));
    const a = agent(app);
    const challenge = await a
      .post('/api/auth/wallet/challenge')
      .send({ address: w.address, chainId: 31337, purpose: 'SIGNUP' });
    const message = challenge.body.message as string;
    const reg = await a.post('/api/auth/wallet/register').send({
      proof: { message, signature: await w.signMessage(message) },
      institution: { name: 'Wallet Sandbox', contactEmail: 'office@wallet-sandbox.test' },
      admin: { name: 'Wanda Wallet', email: 'wanda@wallet-sandbox.test' },
    });
    expect(reg.status, reg.text).toBe(201);
    expect(reg.body.institution).toMatchObject({ status: 'APPROVED', isDemo: true });
    expect(reg.body.user.role).toBe('INSTITUTION_ADMIN');
    expect((await a.post('/api/certificates').send(certificateInput())).status).toBe(201);
  });

  it('exposes the switch to the sign-up page', async () => {
    expect((await request(app).get('/api/auth/config')).body).toEqual({ demoMode: true });
  });

  it('never creates platform admins, whatever the client sends', async () => {
    const res = await agent(app)
      .post('/api/auth/register')
      .send({
        ...registration('mallory@sandbox.test', 'Mallory Sandbox'),
        role: 'PLATFORM_ADMIN',
        isDemo: false,
        status: 'APPROVED',
      });
    expect(res.status, res.text).toBe(201);
    expect(res.body.user.role).toBe('INSTITUTION_ADMIN');
    const user = await prisma.user.findUniqueOrThrow({ where: { email: 'mallory@sandbox.test' } });
    expect(user.role).toBe('INSTITUTION_ADMIN');
    expect(await prisma.user.count({ where: { role: 'PLATFORM_ADMIN' } })).toBe(1); // only the seeded one
  });

  it('cannot take the name of a verified institution (any case or punctuation)', async () => {
    for (const name of ['Alpha University', 'ALPHA  university!', 'alpha-university']) {
      const { res } = await registerPassword(`x${Math.random()}@sandbox.test`, name);
      expect(res.status, name).toBe(409);
      expect(res.body.error.code).toBe('DEMO_NAME_RESERVED');
    }
    // Another demo institution may reuse a demo name, but production names stay reserved
    expect((await registerPassword('ok@sandbox.test', 'Sandbox College')).res.status).toBe(201);
  });

  it('keeps tenants apart: a demo institution cannot see or touch another institution’s records', async () => {
    const real = await loginAs(app, t.adminA.email);
    const created = await real.post('/api/certificates').send(certificateInput());
    expect(created.status).toBe(201);

    const { a: demo } = await registerPassword('sam@sandbox.test');
    const list = await demo.get('/api/certificates');
    expect(list.body.data.map((c: { id: string }) => c.id)).not.toContain(created.body.id);
    expect((await demo.get(`/api/certificates/${created.body.id}`)).status).toBe(404);
    expect((await demo.get('/api/admin/institutions')).status).toBe(403);
    expect((await demo.get('/api/admin/wallet-permissions')).status).toBe(403);
  });

  it('labels demo records in public verification and anchors them on the test chain', async () => {
    const { a: demo } = await registerPassword('sam@sandbox.test');
    const issued = await demo.post('/api/certificates').send(certificateInput());
    const client = chainClient();
    while (await processNextBlockchainJob(client)) {
      /* drain */
    }
    const code = issued.body.code as string;
    const pub = await request(app).get(`/api/public/verify/certificates/${code}`);
    expect(pub.body.certificate).toMatchObject({ code, status: 'VALID', demo: true });
    expect((await client.getCertificate(certIdHash(code))).issuedAt).toBeGreaterThan(0n);

    // A real institution's record is not labelled
    const real = await loginAs(app, t.adminA.email);
    const r = await real.post('/api/certificates').send(certificateInput());
    while (await processNextBlockchainJob(client)) {
      /* drain */
    }
    const realPub = await request(app).get(`/api/public/verify/certificates/${r.body.code}`);
    expect(realPub.body.certificate.demo).toBe(false);
  });

  it('refuses to anchor demo records on a non-test chain and never retries them', async () => {
    const { a: demo } = await registerPassword('sam@sandbox.test');
    const issued = await demo.post('/api/certificates').send(certificateInput());
    const mainnetLike = chainClient();
    mainnetLike.config.chainId = 1; // the guard looks at the configured chain, not the RPC
    expect(await processNextBlockchainJob(mainnetLike)).toBe(true);
    const job = await prisma.blockchainJob.findFirstOrThrow({
      where: { certificateIds: { has: issued.body.id } },
    });
    expect(job.status).toBe('FAILED');
    expect(job.lastError).toContain('test chain');
    const cert = await prisma.certificate.findUniqueOrThrow({ where: { id: issued.body.id } });
    expect(cert.status).toBe('FAILED');
  });

  it('turning Demo Mode off stops demo institutions from issuing, but production keeps working', async () => {
    const { a: demo } = await registerPassword('sam@sandbox.test');
    flag.DEMO_MODE_ENABLED = false;
    const blocked = await demo.post('/api/certificates').send(certificateInput());
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('DEMO_MODE_DISABLED');
    const real = await loginAs(app, t.adminA.email);
    expect((await real.post('/api/certificates').send(certificateInput())).status).toBe(201);
  });
});

describe('demo labels on documents', () => {
  const input = (isDemo: boolean) => ({
    code: 'CC-ABCD-EFGH-JKMN-PQRS',
    recipientName: 'Test Person',
    title: 'Sample',
    description: null,
    grade: null,
    issueDate: new Date(isoDate(0)),
    expiryDate: null,
    institution: { name: 'Sandbox College', logo: null, logoMimeType: null, isDemo },
    template: { layout: 'MODERN' as const, config: {} },
  });

  it('marks demo PDFs as unverified test records and leaves real PDFs untouched', async () => {
    const demo = (await renderCertificatePdf(input(true))).toString('latin1');
    const real = (await renderCertificatePdf(input(false))).toString('latin1');
    expect(demo).toContain('UNVERIFIED TEST RECORD');
    expect(real).not.toContain('UNVERIFIED TEST RECORD');
  });
});
