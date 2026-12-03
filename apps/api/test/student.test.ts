import { id as keccakLabel, Wallet } from 'ethers';
import request from 'supertest';
import { env } from '../src/config/env';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { outbox } from '../src/lib/mailer';
import { processNextBlockchainJob } from '../src/worker/anchoring';
import { generatePendingDocuments } from '../src/worker/documents';
import {
  agent,
  chainClient,
  issueCertificate,
  loginAs,
  makeApp,
  PASSWORD,
  prisma,
  resetDb,
  seedTenants,
} from './helpers';

/** Student certificate wallet: claims, ownership, isolation and privacy against the real database and chain. */
const app = makeApp();
const chain = chainClient();
let t: Awaited<ReturnType<typeof seedTenants>>;
let n = 0;

beforeEach(async () => {
  await resetDb();
  t = await seedTenants();
});

const drain = async () => {
  await generatePendingDocuments();
  while (await processNextBlockchainJob(chain)) {
    /* run every queued job */
  }
};

async function newStudent(email = `student${++n}@example.com`) {
  const s = agent(app);
  const res = await s
    .post('/api/auth/student/register')
    .send({ name: 'Stella Student', email, password: PASSWORD });
  expect(res.status, res.text).toBe(201);
  // Claims need a confirmed mailbox: confirm it through the real emailed link (simulated mailbox)
  let token = '';
  await vi.waitFor(() => {
    const m = outbox.find((x) => x.to === email && x.text.includes('/verify-email/'));
    if (!m) throw new Error('no verification mail yet');
    token = m.text.match(/\/verify-email\/([A-Za-z0-9_-]{43})/)![1]!;
  });
  expect((await agent(app).post('/api/auth/verify-email').send({ token })).status).toBe(200);
  return { s, email };
}

/** An issued certificate for `email` at institution A, plus the admin session. */
async function issuedFor(email: string, title = 'Applied Cryptography') {
  const a = await loginAs(app, t.adminA.email);
  const c = await issueCertificate(a, { recipient: { fullName: 'Stella Student', email }, title });
  await drain();
  const row = await prisma.certificate.findUniqueOrThrow({ where: { id: c.id } });
  return { a, c, row };
}
const invite = async (a: Awaited<ReturnType<typeof loginAs>>, recipientId: string) => {
  const res = await a.post(`/api/recipients/${recipientId}/claim-invitations`).send({});
  expect(res.status, res.text).toBe(201);
  return res.body as { id: string; token: string; url: string; expiresAt: string };
};
const claim = (s: ReturnType<typeof agent>, token: string) =>
  s.post('/api/student/claims').send({ token });

describe('student accounts', () => {
  it('registers a student with no institution and no administrative reach', async () => {
    const { s, email } = await newStudent();
    const me = (await s.get('/api/auth/me')).body;
    expect(me.user).toMatchObject({ role: 'STUDENT', email });
    expect(me.institution).toBeNull();
    expect((await s.get('/api/student/summary')).body).toMatchObject({ total: 0 });
    // Every institution, platform and team endpoint refuses them
    for (const path of [
      '/api/certificates',
      '/api/recipients',
      '/api/batches',
      '/api/templates',
      '/api/users',
      '/api/institution',
      '/api/admin/institutions',
      '/api/audit-logs',
      '/api/anchoring/open',
    ]) {
      expect([401, 403, 404], path).toContain((await s.get(path)).status);
      expect((await s.get(path)).status, path).not.toBe(200);
    }
    // And institution staff cannot use the student API
    const staff = await loginAs(app, t.adminA.email);
    expect((await staff.get('/api/student/summary')).status).toBe(403);
    const dup = await agent(app)
      .post('/api/auth/student/register')
      .send({ name: 'Other', email, password: PASSWORD });
    expect(dup.status).toBe(409);
    // A student can sign in with the shared sign-in
    const again = await agent(app).post('/api/auth/login').send({ email, password: PASSWORD });
    expect(again.status).toBe(200);
    expect(again.body.user.role).toBe('STUDENT');
  });

  it('can never be created through an institution invitation or the team API', async () => {
    const a = await loginAs(app, t.adminA.email);
    const res = await a.post('/api/invitations').send({ email: 'x@example.com', role: 'STUDENT' });
    expect(res.status, res.text).toBe(400);
  });
});

describe('claiming certificates', () => {
  it('needs a one-time link AND the matching student account; the certificate ID or email alone grants nothing', async () => {
    const { s, email } = await newStudent();
    const { a, c, row } = await issuedFor(email);
    // The email matches a recipient, but nothing is owned without a claim
    expect((await s.get('/api/student/summary')).body.total).toBe(0);
    expect((await s.get(`/api/student/certificates/${c.id}`)).status).toBe(404);
    expect((await s.get(`/api/student/certificates/${c.id}/pdf`)).status).toBe(404);
    // A made-up or certificate-code "token" is rejected
    expect((await claim(s, row.code)).status).toBe(400);
    expect((await claim(s, 'A'.repeat(43))).status).toBe(404);

    const inv = await invite(a, c.recipient.id);
    expect(inv.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(inv.url).toContain(`/claim/${inv.token}`);
    // Only the hash is stored
    const stored = await prisma.claimInvitation.findFirstOrThrow();
    expect(JSON.stringify(stored)).not.toContain(inv.token);

    const ok = await claim(s, inv.token);
    expect(ok.status, ok.text).toBe(201);
    expect(ok.body).toMatchObject({ institutionName: expect.any(String), certificates: 1 });
    const summary = (await s.get('/api/student/summary')).body;
    expect(summary).toMatchObject({ total: 1, active: 1, revoked: 0 });
    const mine = (await s.get(`/api/student/certificates/${c.id}`)).body;
    expect(mine).toMatchObject({ code: row.code, state: 'active', pdfReady: true });
    expect(mine.testNetwork).toBe('Local Hardhat'); // anchored on (or bound for) a test chain
    expect(mine.institution).toMatchObject({ demo: false, verified: true });
    await prisma.institution.update({
      where: { id: t.instA.id },
      data: { onchainSuspended: true },
    });
    expect((await s.get(`/api/student/certificates/${c.id}`)).body.institution.verified).toBe(
      false,
    );
    await prisma.institution.update({
      where: { id: t.instA.id },
      data: { onchainSuspended: false },
    });
    // Sharing uses the canonical public link built from APP_URL; the student sees only their own data
    expect(mine.verifyUrl).toBe(`${env.APP_URL.replace(/\/$/, '')}/verify/${row.code}`);
    expect(mine.recipientName).toBe('Stella Student');
    expect(JSON.stringify(mine)).not.toMatch(/email|issuedBy|salt|dataHash/i);
    const pdf = await s.get(`/api/student/certificates/${c.id}/pdf`).buffer(true);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');
  });

  it('cannot be replayed, raced, reused after expiry or invalidation, or claimed by a different email', async () => {
    const { s, email } = await newStudent();
    const { a, c } = await issuedFor(email);

    // Wrong account: a student with another email cannot use the link (and does not burn it)
    const inv = await invite(a, c.recipient.id);
    const other = await newStudent();
    const wrong = await claim(other.s, inv.token);
    expect(wrong.status).toBe(403);
    expect(wrong.body.error.code).toBe('CLAIM_EMAIL_MISMATCH');
    expect((await prisma.claimInvitation.findFirstOrThrow()).usedAt).toBeNull();

    // Two simultaneous redemptions: exactly one wins
    const results = await Promise.all([claim(s, inv.token), claim(s, inv.token)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 410]);
    // Replay after use, by the owner or anyone
    expect((await claim(s, inv.token)).status).toBe(410);
    expect((await claim(other.s, inv.token)).status).toBe(410);
    // The institution cannot issue a link for an already claimed record
    expect(
      (await a.post(`/api/recipients/${c.recipient.id}/claim-invitations`).send({})).status,
    ).toBe(409);

    // Expiry
    const second = await issuedFor(`late${n}@example.com`, 'Late course');
    const late = await newStudent(`late${n}@example.com`);
    const exp = await invite(second.a, second.c.recipient.id);
    await prisma.claimInvitation.update({
      where: { id: exp.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const expired = await claim(late.s, exp.token);
    expect(expired.status).toBe(410);
    expect(expired.body.error.code).toBe('CLAIM_EXPIRED');

    // Invalidation, and a newer link replacing an older one
    const fresh = await invite(second.a, second.c.recipient.id);
    const newer = await invite(second.a, second.c.recipient.id);
    expect((await claim(late.s, fresh.token)).body.error.code).toBe('CLAIM_INVALIDATED');
    expect((await second.a.delete(`/api/recipients/claim-invitations/${newer.id}`)).status).toBe(
      204,
    );
    expect((await claim(late.s, newer.token)).body.error.code).toBe('CLAIM_INVALIDATED');
    expect((await second.a.delete(`/api/recipients/claim-invitations/${newer.id}`)).status).toBe(
      409,
    );
  });

  it('keeps institutions apart: no cross-tenant invitations, students see only their own, many institutions work', async () => {
    const { s, email } = await newStudent();
    const first = await issuedFor(email, 'From A');
    const b = await loginAs(app, t.adminB.email);
    const fromB = await issueCertificate(b, {
      recipient: { fullName: 'Stella Student', email },
      title: 'From B',
    });
    await drain();

    // Institution B cannot create, list or invalidate links for A's recipient
    expect(
      (await b.post(`/api/recipients/${first.c.recipient.id}/claim-invitations`).send({})).status,
    ).toBe(404);
    expect((await b.get(`/api/recipients/${first.c.recipient.id}/claim-invitations`)).status).toBe(
      404,
    );
    const inv = await invite(first.a, first.c.recipient.id);
    expect((await b.delete(`/api/recipients/claim-invitations/${inv.id}`)).status).toBe(404);
    // Issuers cannot create links (admins only)
    const issuer = await loginAs(app, t.issuerA.email);
    expect(
      (await issuer.post(`/api/recipients/${first.c.recipient.id}/claim-invitations`).send({}))
        .status,
    ).toBe(403);

    await claim(s, inv.token);
    // B's certificate is still not theirs until B's own link is redeemed
    expect((await s.get(`/api/student/certificates/${fromB.id}`)).status).toBe(404);
    await claim(s, (await invite(b, fromB.recipient.id)).token);

    const list = (await s.get('/api/student/certificates')).body;
    expect(list.total).toBe(2);
    expect((await s.get('/api/student/summary')).body.institutions).toHaveLength(2);
    const onlyB = (await s.get(`/api/student/certificates?institutionId=${t.instB.id}`)).body;
    expect(onlyB.data.map((x: { title: string }) => x.title)).toEqual(['From B']);
    const searched = (await s.get('/api/student/certificates?search=from a')).body;
    expect(searched.total).toBe(1);
  });

  it('shows live revocation, expiry and pending states, and never exposes another student’s data', async () => {
    const { s, email } = await newStudent();
    const { a, c, row } = await issuedFor(email, 'To be revoked');
    await claim(s, (await invite(a, c.recipient.id)).token);
    await a.post(`/api/certificates/${c.id}/revoke`).send({ reason: 'Issued in error' });
    await drain();
    expect((await s.get(`/api/student/certificates/${c.id}`)).body.state).toBe('revoked');
    expect((await s.get('/api/student/summary')).body).toMatchObject({ revoked: 1, active: 0 });
    expect((await s.get('/api/student/certificates?status=revoked')).body.total).toBe(1);
    // The student never sees the issuer's reason or staff names
    expect(JSON.stringify((await s.get(`/api/student/certificates/${c.id}`)).body)).not.toMatch(
      /Issued in error|Alice|issuedBy/,
    );

    const x = await issuedFor(email, 'Expiring');
    await prisma.certificate.update({
      where: { id: x.c.id },
      data: {
        issueDate: new Date('2019-01-01T00:00:00Z'),
        expiryDate: new Date('2020-01-01T00:00:00Z'),
      },
    });
    expect((await s.get('/api/student/certificates?status=expired')).body.total).toBe(1);

    // Another student cannot read or download anything of theirs (IDOR)
    const intruder = await newStudent();
    for (const path of [
      `/api/student/certificates/${c.id}`,
      `/api/student/certificates/${c.id}/pdf`,
    ]) {
      expect((await intruder.s.get(path)).status, path).toBe(404);
    }
    expect((await intruder.s.get('/api/student/certificates')).body.total).toBe(0);
    // Signed-out visitors get nothing
    expect((await request(app).get('/api/student/summary')).status).toBe(401);
    expect((await request(app).get(`/api/student/certificates/${c.id}/pdf`)).status).toBe(401);
    // The public analysis of the same certificate still works and reflects the revocation
    const analysis = await request(app)
      .get('/api/public/verify/analysis')
      .query({ code: row.code });
    expect(analysis.body.verdict).toBe('REVOKED');
  });

  it('keeps student personal data out of public responses, and the claim preview shows only a hint', async () => {
    const { s, email } = await newStudent();
    const { a, c, row } = await issuedFor(email);
    const inv = await invite(a, c.recipient.id);
    const preview = await request(app).get(`/api/auth/claims/${inv.token}`);
    expect(preview.status).toBe(200);
    expect(Object.keys(preview.body).sort()).toEqual(['emailHint', 'expiresAt', 'institutionName']);
    expect(preview.body.emailHint).toBe(`${email[0]}***@example.com`);
    await claim(s, inv.token);
    expect((await request(app).get(`/api/auth/claims/${inv.token}`)).status).toBe(410);
    const text = JSON.stringify([
      preview.body,
      (await request(app).get(`/api/public/verify/certificates/${row.code}`)).body,
      (await request(app).get(`/api/public/verify/certificates/${row.code}/proof`)).body,
      (await request(app).get(`/api/public/verify/certificates/${row.code}/timeline`)).body,
      (await request(app).get('/api/public/verify/analysis').query({ code: row.code })).body,
    ]);
    expect(text).not.toContain(email);
  });
});

describe('student wallet sign-up', () => {
  it('registers with MetaMask, then signs in by wallet, with no institution or admin rights', async () => {
    const w = new Wallet(keccakLabel('certichain-test-wallet:student'));
    const a = agent(app);
    const prove = async (purpose: 'SIGNUP' | 'LOGIN') => {
      const ch = await a
        .post('/api/auth/wallet/challenge')
        .send({ address: w.address, chainId: 31337, purpose });
      expect(ch.status, ch.text).toBe(201);
      return { message: ch.body.message, signature: await w.signMessage(ch.body.message) };
    };
    const reg = await a
      .post('/api/auth/student/wallet-register')
      .send({ name: 'Walt Wallet', email: 'walt@example.com', proof: await prove('SIGNUP') });
    expect(reg.status, reg.text).toBe(201);
    expect(reg.body.user.role).toBe('STUDENT');
    expect(reg.body.institution).toBeNull();
    expect(reg.body.authMethods).toMatchObject({ password: false, wallets: 1 });
    expect((await a.get('/api/student/summary')).status).toBe(200);
    expect((await a.get('/api/certificates')).status).toBe(403);

    const again = agent(app);
    const ch = await again
      .post('/api/auth/wallet/challenge')
      .send({ address: w.address, chainId: 31337, purpose: 'LOGIN' });
    const login = await again.post('/api/auth/wallet/login').send({
      message: ch.body.message,
      signature: await w.signMessage(ch.body.message),
    });
    expect(login.status, login.text).toBe(200);
    expect(login.body.user.role).toBe('STUDENT');
  });
});
