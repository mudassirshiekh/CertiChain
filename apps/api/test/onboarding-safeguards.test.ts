import { certIdHash, sha256Bytes } from '@certichain/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '../src/config/env';
import { renderCertificatePdf } from '../src/pdf/render';
import { processNextBlockchainJob } from '../src/worker/anchoring';
import {
  EVIDENCE,
  PASSWORD,
  agent,
  approvalBody,
  chainClient,
  createInstitution,
  createUser,
  issueCertificate,
  loginAs,
  makeApp,
  prisma,
  resetDb,
  seedTenants,
  verifyAdminEmail,
} from './helpers';

/**
 * Safeguards for onboarding real institutions: a verified identity is locked, names cannot be taken
 * over, approval needs proof, a suspended issuer issues nothing, and demo records stay demo.
 */
const app = makeApp();
const chain = chainClient();
const flags = env as { DEMO_MODE_ENABLED: boolean };
let t: Awaited<ReturnType<typeof seedTenants>>;

beforeEach(async () => {
  await resetDb();
  t = await seedTenants();
  flags.DEMO_MODE_ENABLED = false;
});
afterEach(() => {
  flags.DEMO_MODE_ENABLED = false;
  vi.restoreAllMocks();
});

const platform = () => loginAs(app, t.platformAdmin.email);
const statusUrl = (id: string) => `/api/admin/institutions/${id}/status`;
const identityUrl = (id: string) => `/api/admin/institutions/${id}/identity`;
const institution = (id: string) => prisma.institution.findUniqueOrThrow({ where: { id } });

/** Makes every session of the user older than the recent-sign-in window. */
const ageSessions = (userId: string) =>
  prisma.session.updateMany({
    where: { userId },
    data: { authenticatedAt: new Date(Date.now() - 24 * 3_600_000) },
  });

async function pendingInstitution(name?: string, emailVerified = true) {
  const inst = await createInstitution({ status: 'PENDING', ...(name && { name }) });
  await createUser({ role: 'INSTITUTION_ADMIN', institutionId: inst.id });
  if (emailVerified) await verifyAdminEmail(inst.id);
  return inst;
}

const registration = (name: string, email: string) => ({
  institution: { name, contactEmail: `office-${email}` },
  admin: { name: 'Robin Registrar', email, password: PASSWORD },
});
const register = (name: string, email: string) =>
  agent(app).post('/api/auth/register').send(registration(name, email));

async function drain() {
  let n = 0;
  while (await processNextBlockchainJob(chain)) n++;
  return n;
}
const jobOf = (certificateId: string, type: 'ISSUE' | 'REVOKE' = 'ISSUE') =>
  prisma.blockchainJob.findFirstOrThrow({
    where: { certificateIds: { has: certificateId }, type },
  });
const certificate = (id: string) => prisma.certificate.findUniqueOrThrow({ where: { id } });
const makeDue = () => prisma.blockchainJob.updateMany({ data: { runAfter: new Date(0) } });

describe('verified identity is locked', () => {
  it.each([
    ['name', 'Alpha University of Excellence'],
    ['contactEmail', 'new-contact@example.com'],
    ['website', 'https://somewhere-else.example'],
  ])('an approved institution cannot change its own %s', async (field, value) => {
    const a = await loginAs(app, t.adminA.email);
    const before = await institution(t.instA.id);
    const res = await a.patch('/api/institution').send({ [field]: value });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('IDENTITY_LOCKED');
    expect(await institution(t.instA.id)).toEqual(before);
  });

  it('refuses the whole request when a locked field comes with an allowed one', async () => {
    const a = await loginAs(app, t.adminA.email);
    const res = await a
      .patch('/api/institution')
      .send({ name: 'Another Name', description: 'New text' });
    expect(res.status).toBe(409);
    expect((await institution(t.instA.id)).description).toBeNull();
  });

  it('still accepts unchanged identity values and non-identity edits', async () => {
    const a = await loginAs(app, t.adminA.email);
    const res = await a.patch('/api/institution').send({
      name: t.instA.name,
      contactEmail: t.instA.contactEmail,
      website: null,
      description: 'Founded long ago',
    });
    expect(res.status, res.text).toBe(200);
    expect(res.body.description).toBe('Founded long ago');
  });

  it('a pending institution can still correct its details, but not take a verified name', async () => {
    const reg = agent(app);
    await reg.post('/api/auth/register').send(registration('Typo Univercity', 'typo@example.com'));
    const fixed = await reg.patch('/api/institution').send({ name: 'Typo University' });
    expect(fixed.status, fixed.text).toBe(200);
    const taken = await reg.patch('/api/institution').send({ name: 'ALPHA-university' });
    expect(taken.body.error.code).toBe('INSTITUTION_NAME_TAKEN');
  });

  it('keeps an audit trail of logo changes by fingerprint', async () => {
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64',
    );
    const a = await loginAs(app, t.adminA.email);
    expect(
      (await a.put('/api/institution/logo').set('Content-Type', 'image/png').send(png)).status,
    ).toBe(200);
    expect((await a.delete('/api/institution/logo')).status).toBe(200);
    const logs = await prisma.auditLog.findMany({
      where: { action: 'INSTITUTION_UPDATED', institutionId: t.instA.id },
      orderBy: { createdAt: 'asc' },
    });
    const sha = sha256Bytes(png);
    expect(logs.map((l) => l.metadata)).toEqual([
      { changedFields: ['logo'], previousLogoSha256: null, logoSha256: sha },
      { changedFields: ['logo'], previousLogoSha256: sha, logoSha256: null },
    ]);
  });
});

describe('reserved and duplicate names', () => {
  it.each(['Alpha University', 'alpha   university', 'ALPHA-UNIVERSITY.', 'Alpha (University)'])(
    'registration cannot take the verified name as "%s"',
    async (name) => {
      const res = await register(name, 'copy@example.com');
      expect(res.status, res.text).toBe(409);
      expect(res.body.error.code).toBe('INSTITUTION_NAME_TAKEN');
      expect(await prisma.user.count({ where: { email: 'copy@example.com' } })).toBe(0);
    },
  );

  it('keeps the name claimed while its institution is suspended', async () => {
    await prisma.institution.update({ where: { id: t.instA.id }, data: { status: 'SUSPENDED' } });
    const res = await register('Alpha University', 'copy@example.com');
    expect(res.body.error.code).toBe('INSTITUTION_NAME_TAKEN');
  });

  it('a demo account cannot use the name of any non-demo institution, even a pending one', async () => {
    await pendingInstitution('Waiting Polytechnic');
    flags.DEMO_MODE_ENABLED = true;
    for (const name of ['Alpha University', 'waiting polytechnic']) {
      const res = await register(name, 'demo@example.com');
      expect(res.body.error.code).toBe('DEMO_NAME_RESERVED');
    }
    const demo = agent(app);
    const ok = await demo
      .post('/api/auth/register')
      .send(registration('Practice School', 'demo@example.com'));
    expect(ok.status, ok.text).toBe(201);
    const renamed = await demo.patch('/api/institution').send({ name: 'Beta College' });
    expect(renamed.body.error.code).toBe('DEMO_NAME_RESERVED');
  });

  it('only one of two namesakes can be approved, even at the same moment', async () => {
    const first = await pendingInstitution('Gamma Academy');
    const second = await pendingInstitution('gamma academy');
    const p = await platform();
    const results = await Promise.all(
      [first, second].map(async (i) => p.patch(statusUrl(i.id)).send(await approvalBody(i.id))),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(results.find((r) => r.status === 409)!.body.error.code).toBe('INSTITUTION_NAME_TAKEN');
    expect(
      await prisma.institution.count({
        where: { id: { in: [first.id, second.id] }, status: 'APPROVED' },
      }),
    ).toBe(1);
  });
});

describe('approval requirements', () => {
  const expectRefused = async (id: string, body: object, status: number, code: string) => {
    const res = await (await platform()).patch(statusUrl(id)).send(body);
    expect(res.status, res.text).toBe(status);
    expect(res.body.error.code).toBe(code);
    expect((await institution(id)).status).toBe('PENDING');
  };

  it('needs verification evidence', async () => {
    const inst = await pendingInstitution();
    const full = await approvalBody(inst.id);
    await expectRefused(inst.id, { status: 'APPROVED' }, 400, 'VERIFICATION_EVIDENCE_REQUIRED');
    await expectRefused(
      inst.id,
      { status: 'APPROVED', evidence: full.evidence },
      400,
      'VERIFICATION_EVIDENCE_REQUIRED',
    );
    await expectRefused(
      inst.id,
      { ...full, evidence: { method: 'OTHER', note: 'looks fine' } },
      400,
      'VALIDATION_ERROR',
    );
  });

  it('needs an administrator with a verified email', async () => {
    const inst = await pendingInstitution(undefined, false);
    await expectRefused(inst.id, await approvalBody(inst.id), 409, 'ADMIN_EMAIL_UNVERIFIED');
  });

  it('is refused when the details changed after they were reviewed', async () => {
    const inst = await pendingInstitution();
    const reviewed = await approvalBody(inst.id);
    await prisma.institution.update({
      where: { id: inst.id },
      data: { website: 'https://swapped.example' },
    });
    await expectRefused(inst.id, reviewed, 409, 'DETAILS_CHANGED');
  });

  it('needs a recent sign-in to approve or reject, but not to suspend', async () => {
    const inst = await pendingInstitution();
    const p = await platform();
    await ageSessions(t.platformAdmin.id);
    for (const body of [await approvalBody(inst.id), { status: 'REJECTED', reason: 'Unknown' }]) {
      const res = await p.patch(statusUrl(inst.id)).send(body);
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('RECENT_AUTH_REQUIRED');
    }
    const urgent = await p
      .patch(statusUrl(t.instA.id))
      .send({ status: 'SUSPENDED', reason: 'Compromised account' });
    expect(urgent.status, urgent.text).toBe(200);
    const back = await p.patch(statusUrl(t.instA.id)).send(await approvalBody(t.instA.id));
    expect(back.body.error.code).toBe('RECENT_AUTH_REQUIRED');
  });

  it('records the evidence where only platform administrators can read it', async () => {
    const inst = await pendingInstitution();
    const p = await platform();
    expect((await p.patch(statusUrl(inst.id)).send(await approvalBody(inst.id))).status).toBe(200);

    const record = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'INSTITUTION_VERIFICATION_RECORDED' },
    });
    expect(record).toMatchObject({
      actorUserId: t.platformAdmin.id,
      entityId: inst.id,
      institutionId: null,
    });
    expect(record.metadata).toMatchObject({ method: EVIDENCE.method, note: EVIDENCE.note });

    const admin = await prisma.user.findFirstOrThrow({ where: { institutionId: inst.id } });
    const theirs = await (await loginAs(app, admin.email)).get('/api/audit-logs?pageSize=100');
    expect(theirs.status).toBe(200);
    expect(JSON.stringify(theirs.body)).not.toContain(EVIDENCE.note);
    expect(JSON.stringify((await p.get('/api/audit-logs?pageSize=100')).body)).toContain(
      EVIDENCE.note,
    );
  });

  it('shows the platform admin who administers the institution', async () => {
    const inst = await pendingInstitution(undefined, false);
    const res = await (await platform()).get(`/api/admin/institutions/${inst.id}`);
    expect(res.body.administrator).toMatchObject({ emailVerified: false });
    expect(res.body).not.toHaveProperty('users');
  });
});

describe('controlled change of a verified identity', () => {
  const change = { name: 'Alpha University of Technology', evidence: EVIDENCE };

  it('is for a recently signed-in platform administrator only', async () => {
    for (const email of [t.adminA.email, t.adminB.email, t.issuerA.email]) {
      const res = await (await loginAs(app, email)).patch(identityUrl(t.instA.id)).send(change);
      expect(res.status).toBe(403);
    }
    expect((await agent(app).patch(identityUrl(t.instA.id)).send(change)).status).toBe(401);
    const p = await platform();
    await ageSessions(t.platformAdmin.id);
    const stale = await p.patch(identityUrl(t.instA.id)).send(change);
    expect(stale.body.error.code).toBe('RECENT_AUTH_REQUIRED');
    expect((await institution(t.instA.id)).name).toBe('Alpha University');
  });

  it('validates evidence, state and names', async () => {
    const p = await platform();
    const attempt = async (id: string, body: object) =>
      (await p.patch(identityUrl(id)).send(body)).body.error.code;
    expect(await attempt(t.instA.id, { name: 'No Evidence' })).toBe('VALIDATION_ERROR');
    expect(await attempt(t.instA.id, { evidence: EVIDENCE })).toBe('VALIDATION_ERROR');
    expect(await attempt(t.instA.id, { name: t.instA.name, evidence: EVIDENCE })).toBe('NO_CHANGE');
    expect(await attempt(t.instA.id, { name: 'beta college', evidence: EVIDENCE })).toBe(
      'INSTITUTION_NAME_TAKEN',
    );
    const pending = await pendingInstitution();
    expect(await attempt(pending.id, change)).toBe('IDENTITY_NOT_LOCKED');
    const demo = await createInstitution({ isDemo: true });
    expect(await attempt(demo.id, change)).toBe('DEMO_NOT_VERIFIABLE');
  });

  it('changes the name without touching ids, certificates or proofs, and records both audits', async () => {
    const a = await loginAs(app, t.adminA.email);
    const issued = await issueCertificate(a);
    await drain();
    const before = await certificate(issued.id);

    const res = await (await platform()).patch(identityUrl(t.instA.id)).send(change);
    expect(res.status, res.text).toBe(200);
    expect(res.body).toMatchObject({
      name: change.name,
      slug: t.instA.slug,
      onchainIssuerId: t.instA.onchainIssuerId,
    });
    expect(await certificate(issued.id)).toEqual(before);
    const visible = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'INSTITUTION_IDENTITY_CHANGED' },
    });
    expect(visible.institutionId).toBe(t.instA.id);
    expect(visible.metadata).toEqual({
      changes: [{ field: 'name', from: 'Alpha University', to: change.name }],
    });
    expect(
      await prisma.auditLog.count({
        where: { action: 'INSTITUTION_VERIFICATION_RECORDED', institutionId: null },
      }),
    ).toBe(1);
  });
});

describe('suspended institutions cannot complete queued issuance', () => {
  const suspend = async () => {
    const res = await (
      await platform()
    )
      .patch(statusUrl(t.instA.id))
      .send({ status: 'SUSPENDED', reason: 'Compliance review' });
    expect(res.status, res.text).toBe(200);
  };
  const expectHeld = async (certificateId: string) => {
    expect(await jobOf(certificateId)).toMatchObject({
      status: 'QUEUED',
      attempts: 0,
      txHash: null,
    });
    const cert = await certificate(certificateId);
    expect(cert.status).toBe('PENDING');
    expect((await chain.getCertificate(certIdHash(cert.code))).issuedAt).toBe(0n);
  };

  it('holds the job, lets others continue, and completes it after reinstatement', async () => {
    const held = await issueCertificate(await loginAs(app, t.adminA.email));
    const other = await issueCertificate(await loginAs(app, t.adminB.email));
    await suspend();

    expect(await drain()).toBe(1); // only the other institution's job
    expect((await certificate(other.id)).status).toBe('ISSUED');
    await expectHeld(held.id);

    await verifyAdminEmail(t.instA.id);
    const back = await (
      await platform()
    )
      .patch(statusUrl(t.instA.id))
      .send(await approvalBody(t.instA.id));
    expect(back.status, back.text).toBe(200);
    expect(await drain()).toBe(1);
    expect((await certificate(held.id)).status).toBe('ISSUED');
  });

  it('holds issuance while the issuer is suspended on-chain', async () => {
    const held = await issueCertificate(await loginAs(app, t.adminA.email));
    await prisma.institution.update({
      where: { id: t.instA.id },
      data: { onchainSuspended: true },
    });
    expect(await drain()).toBe(0);
    await expectHeld(held.id);
  });

  it('sends nothing when the suspension lands after the job was claimed', async () => {
    const held = await issueCertificate(await loginAs(app, t.adminA.email));
    const read = chain.getCertificate.bind(chain);
    const spy = vi.spyOn(chain, 'getCertificate').mockImplementationOnce(async (hash) => {
      await prisma.institution.update({ where: { id: t.instA.id }, data: { status: 'SUSPENDED' } });
      return read(hash);
    });
    const issue = vi.spyOn(chain, 'issue');

    expect(await processNextBlockchainJob(chain)).toBe(true);
    expect(spy).toHaveBeenCalled();
    expect(issue).not.toHaveBeenCalled();
    vi.restoreAllMocks();
    await expectHeld(held.id);
    expect((await jobOf(held.id)).lastError).toContain('Held');
    await makeDue();
    expect(await drain()).toBe(0);
  });

  it('still writes revocations for a suspended institution', async () => {
    const a = await loginAs(app, t.adminA.email);
    const c = await issueCertificate(a);
    await drain();
    expect(
      (await a.post(`/api/certificates/${c.id}/revoke`).send({ reason: 'Issued in error' })).status,
    ).toBe(200);
    await suspend();
    expect(await drain()).toBe(1);
    expect((await chain.getCertificate(certIdHash(c.code))).revokedAt).toBeGreaterThan(0n);
  });
});

describe('demo classification cannot be changed in the database', () => {
  const guard = /fixed at creation|cannot move to another institution/;

  it('never turns a demo institution into a real one, or back', async () => {
    const demo = await createInstitution({ isDemo: true });
    await expect(
      prisma.institution.update({ where: { id: demo.id }, data: { isDemo: false } }),
    ).rejects.toThrow(guard);
    await expect(
      prisma.institution.update({ where: { id: t.instA.id }, data: { isDemo: true } }),
    ).rejects.toThrow(guard);
    await expect(
      prisma.$executeRaw`UPDATE institutions SET is_demo = false WHERE id = ${demo.id}::uuid`,
    ).rejects.toThrow(guard);
    expect((await institution(demo.id)).isDemo).toBe(true);
  });

  it('fixes the on-chain issuer id and keeps certificates with their institution', async () => {
    await expect(
      prisma.institution.update({
        where: { id: t.instA.id },
        data: { onchainIssuerId: `0x${'8'.repeat(64)}` },
      }),
    ).rejects.toThrow(guard);
    const c = await issueCertificate(await loginAs(app, t.adminA.email));
    await expect(
      prisma.certificate.update({ where: { id: c.id }, data: { institutionId: t.instB.id } }),
    ).rejects.toThrow(guard);
  });

  it('leaves ordinary updates alone', async () => {
    const demo = await createInstitution({ isDemo: true });
    await expect(
      prisma.institution.update({
        where: { id: demo.id },
        data: { name: 'Renamed Demo', status: 'SUSPENDED', isDemo: true },
      }),
    ).resolves.toMatchObject({ isDemo: true });
  });
});

describe('test-network label', () => {
  const render = (testNetwork: string | null) =>
    renderCertificatePdf({
      code: 'CC-ABCD-EFGH-JKMN-PQRS',
      recipientName: 'Grace Hopper',
      title: 'Course',
      description: null,
      grade: null,
      issueDate: new Date('2026-06-30T00:00:00Z'),
      expiryDate: null,
      institution: { name: 'Alpha University', logo: null, logoMimeType: null },
      template: { layout: 'MODERN', config: {} },
      testNetwork,
    });

  it('marks PDFs rendered for a test network, and only those', async () => {
    expect((await render('BNB Smart Chain Testnet')).toString('latin1')).toContain('test-network');
    expect((await render(null)).toString('latin1')).not.toContain('test-network');
  });

  it('marks an issued certificate according to its registry chain', async () => {
    const a = await loginAs(app, t.adminA.email);
    const c = await issueCertificate(a);
    const pdf = await a.get(`/api/certificates/${c.id}/pdf`).buffer(true);
    expect(Buffer.from(pdf.body).toString('latin1')).toContain('test-network');
    expect(sha256Bytes(Buffer.from(pdf.body))).toBe((await certificate(c.id)).fileHash);
  });
});
