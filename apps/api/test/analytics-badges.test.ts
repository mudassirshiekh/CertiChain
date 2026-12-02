import { beforeEach, describe, expect, it } from 'vitest';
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

/** W18: analytics aggregation/privacy and off-chain skill badges, against the real database and chain. */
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

const png = (w: number, h: number) => {
  const b = Buffer.alloc(40);
  Buffer.from('89504e470d0a1a0a', 'hex').copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write('IHDR', 12, 'latin1');
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return b;
};

const revoke = (id: string) =>
  prisma.certificate.update({
    where: { id },
    data: {
      status: 'REVOKED',
      revokedAt: new Date(),
      revokedById: t.adminA.id,
      revocationReason: 'Test revocation',
    },
  });

const badgeBody = (name = 'Cloud Security') => ({
  name,
  description: 'Demonstrates practical cloud security skills.',
  category: 'Technical',
  criteria: 'Complete the lab series and pass the final assessment.',
  style: 'shield',
  icon: 'code',
  color: '#0f766e',
});

describe('analytics', () => {
  it('aggregates this institution only, counts a shared batch transaction once, and is private', async () => {
    const a = await loginAs(app, t.adminA.email);
    for (const [i, title] of ['Data Science', 'Data Science', 'Ethics'].entries()) {
      await issueCertificate(a, {
        title,
        recipient: { fullName: `Person ${i}`, email: `p${i}@example.com` },
      });
    }
    await drain();
    const b = await loginAs(app, t.adminB.email);
    await issueCertificate(b, {
      title: 'Beta Only',
      recipient: { fullName: 'Bo', email: 'bo@example.com' },
    });
    await drain();

    const res = await a.get('/api/analytics');
    expect(res.status, res.text).toBe(200);
    expect(res.body.totals).toMatchObject({
      total: 3,
      anchored: 3,
      active: 3,
      revoked: 0,
      pending: 0,
    });
    expect(res.body.byCourse).toEqual([
      { label: 'Data Science', count: 2 },
      { label: 'Ethics', count: 1 },
    ]);
    expect(res.body.byTemplate.reduce((s: number, r: { count: number }) => s + r.count, 0)).toBe(3);
    expect(JSON.stringify(res.body)).not.toContain('Beta Only');
    // Built-in templates have no institution but must keep their name (never "Deleted template")
    expect(res.body.byTemplate.map((r: { label: string }) => r.label)).not.toContain(
      'Deleted template',
    );
    expect(res.body.issuance.monthly[0].count).toBe(3);
    expect(res.body.blockchain.certificatesAnchored).toBe(3);
    // Recipient details never appear
    expect(JSON.stringify(res.body)).not.toMatch(/@example\.com|Person \d/);

    // Same transaction on two certificates: one transaction, one fee row
    const certs = await prisma.certificate.findMany({
      where: { institutionId: t.instA.id },
      select: { id: true, chainId: true },
    });
    const hash = `0x${'ab'.repeat(32)}`;
    await prisma.certificate.updateMany({
      where: { id: { in: certs.map((c) => c.id) } },
      data: { txHash: hash, chainId: 31337 },
    });
    await prisma.chainTxFee.create({
      data: { chainId: 31337, txHash: hash, gasUsed: 100_000n, feeWei: 2_000_000_000_000n },
    });
    const shared = (await a.get('/api/analytics')).body.blockchain;
    expect(shared.issueTransactions).toBe(1);
    expect(shared.certificatesAnchored).toBe(3);
    expect(shared.certificatesPerTransaction).toBe(3);
    expect(shared.fees).toHaveLength(1);
    expect(shared.fees[0]).toMatchObject({
      transactions: 1,
      withRecordedFee: 1,
      gasUsed: '100000',
      feeWei: '2000000000000',
    });
    // Another institution never sees that fee
    const other = (await b.get('/api/analytics')).body.blockchain;
    expect(other.fees.every((f: { feeWei: string }) => f.feeWei !== '2000000000000')).toBe(true);
  });

  it('records the real receipt cost when anchoring, and reports unrecorded fees honestly', async () => {
    const a = await loginAs(app, t.adminA.email);
    await issueCertificate(a);
    await drain();
    const fees = await prisma.chainTxFee.findMany();
    expect(fees).toHaveLength(1);
    expect(fees[0]!.gasUsed).toBeGreaterThan(0n);
    await prisma.chainTxFee.deleteMany();
    const row = (await a.get('/api/analytics')).body.blockchain.fees[0];
    expect(row).toMatchObject({ transactions: 1, withRecordedFee: 0, feeWei: '0' });
  });

  it('counts statuses, expiry and the date range', async () => {
    const a = await loginAs(app, t.adminA.email);
    const ids: string[] = [];
    for (let i = 0; i < 4; i++) {
      ids.push(
        (
          await issueCertificate(a, {
            recipient: { fullName: `R ${i}`, email: `r${i}@example.com` },
          })
        ).id,
      );
    }
    await drain();
    await revoke(ids[0]!);
    await prisma.certificate.update({
      where: { id: ids[1]! },
      data: { issueDate: new Date('2019-01-01'), expiryDate: new Date('2020-01-01') },
    });
    const totals = (await a.get('/api/analytics')).body.totals;
    expect(totals).toMatchObject({ total: 4, revoked: 1, expired: 1, active: 2, pending: 0 });
    const future = (await a.get('/api/analytics?from=2999-01-01&to=2999-12-31')).body;
    expect(future.totals.total).toBe(0);
    expect(future.issuance.daily.every((p: { count: number }) => p.count === 0)).toBe(true);
    expect((await a.get('/api/analytics?from=2025-02-01&to=2025-01-01')).status).toBe(400);
    expect((await a.get('/api/analytics?from=nope')).status).toBe(400);
  });

  it('counts verification activity by method for its own certificates only', async () => {
    const a = await loginAs(app, t.adminA.email);
    const c = await issueCertificate(a);
    await drain();
    const cb = await issueCertificate(await loginAs(app, t.adminB.email), {
      recipient: { fullName: 'Bo', email: 'bo@example.com' },
    });
    await prisma.verificationEvent.createMany({
      data: [
        { certificateId: c.id, method: 'QR', result: 'VALID' },
        { certificateId: c.id, method: 'QR', result: 'VALID' },
        { certificateId: c.id, method: 'ID', result: 'REVOKED' },
        { certificateId: cb.id, method: 'UPLOAD', result: 'VALID' },
        { certificateId: null, method: 'ID', result: 'NOT_FOUND' },
      ],
    });
    const v = (await a.get('/api/analytics')).body.verification;
    expect(v.total).toBe(3);
    expect(v.byMethod).toEqual({ ID: 1, QR: 2, UPLOAD: 0 });
    expect(v.byResult).toEqual({ VALID: 2, REVOKED: 1 });
  });

  it('reports claim statistics', async () => {
    const a = await loginAs(app, t.adminA.email);
    const c1 = await issueCertificate(a, {
      recipient: { fullName: 'One', email: 'one@example.com' },
    });
    await issueCertificate(a, { recipient: { fullName: 'Two', email: 'two@example.com' } });
    const s = agent(app);
    const reg = await s
      .post('/api/auth/student/register')
      .send({ name: 'One', email: 'one@example.com', password: PASSWORD });
    await prisma.recipient.update({
      where: {
        id: (await prisma.certificate.findUniqueOrThrow({ where: { id: c1.id } })).recipientId,
      },
      data: { userId: reg.body.user.id, claimedAt: new Date() },
    });
    const claims = (await a.get('/api/analytics')).body.claims;
    expect(claims).toMatchObject({
      recipientsWithCertificates: 2,
      claimedRecipients: 1,
      claimRate: 0.5,
    });
  });

  it('exports CSV safely and keeps analytics to institution staff', async () => {
    const a = await loginAs(app, t.adminA.email);
    const c = await issueCertificate(a, { title: 'Normal' });
    await prisma.certificate.update({ where: { id: c.id }, data: { title: '=HYPERLINK("x")' } });
    const csv = await a.get('/api/analytics/export.csv');
    expect(csv.status).toBe(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text).toContain('section,metric,value');
    expect(csv.text).toContain(`"'=HYPERLINK(""x"")"`);
    expect(csv.text).not.toMatch(/,=HYPERLINK/);
    // Issuers may read; students, platform admins and anonymous users may not
    expect((await (await loginAs(app, t.issuerA.email)).get('/api/analytics')).status).toBe(200);
    expect((await agent(app).get('/api/analytics')).status).toBe(401);
    expect((await (await loginAs(app, t.platformAdmin.email)).get('/api/analytics')).status).toBe(
      403,
    );
    const s = agent(app);
    const rs = await s
      .post('/api/auth/student/register')
      .send({ name: 'Sam Student', email: 'sam@example.com', password: PASSWORD });
    expect(rs.status, rs.text).toBe(201);
    expect((await s.get('/api/analytics')).status).toBe(403);
    expect((await s.get('/api/analytics/export.csv')).status).toBe(403);
  });
});

describe('skill badges', () => {
  async function setup() {
    const a = await loginAs(app, t.adminA.email);
    const cert = await issueCertificate(a, {
      recipient: { fullName: 'Priya Sharma', email: 'priya@example.com' },
    });
    await drain();
    const full = await prisma.certificate.findUniqueOrThrow({ where: { id: cert.id } });
    const badge = (await a.post('/api/badges').send(badgeBody())).body as { id: string };
    return { a, cert: full, badge };
  }

  it('lets only institution admins manage badges, within their own institution', async () => {
    const a = await loginAs(app, t.adminA.email);
    const created = await a.post('/api/badges').send(badgeBody());
    expect(created.status, created.text).toBe(201);
    expect((await a.post('/api/badges').send(badgeBody())).status).toBe(409);
    expect((await a.post('/api/badges').send({ ...badgeBody('Bad'), color: 'red' })).status).toBe(
      400,
    );
    expect((await a.post('/api/badges').send({ ...badgeBody('Bad2'), style: 'blob' })).status).toBe(
      400,
    );

    const issuer = await loginAs(app, t.issuerA.email);
    expect((await issuer.get('/api/badges')).body.data).toHaveLength(1);
    expect((await issuer.post('/api/badges').send(badgeBody('Nope'))).status).toBe(403);
    expect(
      (await issuer.patch(`/api/badges/${created.body.id}`).send({ name: 'Hijack' })).status,
    ).toBe(403);

    const b = await loginAs(app, t.adminB.email);
    expect((await b.get('/api/badges')).body.data).toEqual([]);
    expect((await b.get(`/api/badges/${created.body.id}`)).status).toBe(404);
    expect((await b.patch(`/api/badges/${created.body.id}`).send({ name: 'Hijack' })).status).toBe(
      404,
    );
    expect(
      (await b.post(`/api/badges/${created.body.id}/awards`).send({ recipientIds: [t.instA.id] }))
        .status,
    ).toBe(404);

    const edited = await a.patch(`/api/badges/${created.body.id}`).send({ color: '#1d4ed8' });
    expect(edited.body.color).toBe('#1d4ed8');
    expect(
      (await a.patch(`/api/badges/${created.body.id}`).send({ status: 'ARCHIVED' })).body.status,
    ).toBe('ARCHIVED');
  });

  it('validates uploaded badge images', async () => {
    const a = await loginAs(app, t.adminA.email);
    const up = (buf: Buffer) =>
      a.post('/api/badges/images').set('Content-Type', 'application/octet-stream').send(buf);
    expect((await up(Buffer.from('<svg onload=alert(1)></svg>'))).status).toBe(400);
    expect((await up(png(64, 64))).status).toBe(400); // too small
    expect((await up(png(512, 256))).status).toBe(400); // not square
    expect((await up(Buffer.concat([png(256, 256), Buffer.alloc(600 * 1024)]))).status).toBe(413); // too big
    const ok = await up(png(256, 256));
    expect(ok.status, ok.text).toBe(201);
    const body = { ...badgeBody('With image'), imageAssetId: ok.body.id };
    expect((await a.post('/api/badges').send(body)).status).toBe(201);
    // Another institution cannot use this image
    const b = await loginAs(app, t.adminB.email);
    expect(
      (await b.post('/api/badges').send({ ...badgeBody('Stolen'), imageAssetId: ok.body.id }))
        .status,
    ).toBe(400);
    expect((await b.get(`/api/badges/images/${ok.body.id}`)).status).toBe(404);
  });

  it('awards explicitly, links a certificate, and exposes only masked data publicly', async () => {
    const { a, cert, badge } = await setup();
    const award = await a
      .post(`/api/badges/${badge.id}/awards`)
      .send({ recipientIds: [cert.recipientId], certificateId: cert.id });
    expect(award.status, award.text).toBe(201);
    const row = award.body.awarded[0];
    expect(row.verifyId).toMatch(/^BG-[A-Z0-9]{4}(-[A-Z0-9]{4}){3}$/);
    // Awarding twice is skipped, never duplicated
    const again = await a
      .post(`/api/badges/${badge.id}/awards`)
      .send({ recipientIds: [cert.recipientId] });
    expect(again.body).toMatchObject({ awarded: [], skipped: [{ reason: 'ALREADY_AWARDED' }] });

    const pub = await agent(app).get(`/api/public/badges/${row.verifyId}`);
    expect(pub.status).toBe(200);
    expect(pub.body).toMatchObject({
      name: 'Cloud Security',
      state: 'active',
      recipientLabel: 'Priya S.',
      demo: false,
      badgeEvidence: { anchored: false },
      linkedCertificate: { code: cert.code, anchored: true, status: 'ISSUED' },
    });
    const text = JSON.stringify(pub.body);
    expect(text).not.toContain('priya@example.com');
    expect(text).not.toContain('Priya Sharma');
    expect(text).not.toContain(t.instA.id);
    expect((await agent(app).get('/api/public/badges/BG-AAAA-AAAA-AAAA-AAAA')).status).toBe(404);
    expect((await agent(app).get('/api/public/badges/not-a-code')).status).toBe(400);
  });

  it('rejects a certificate or recipient from another institution or recipient', async () => {
    const { a, cert, badge } = await setup();
    const other = await issueCertificate(a, {
      recipient: { fullName: 'Other', email: 'other@example.com' },
    });
    await drain();
    const mismatched = await a
      .post(`/api/badges/${badge.id}/awards`)
      .send({ recipientIds: [cert.recipientId], certificateId: other.id });
    expect(mismatched.status).toBe(400);
    const bCert = await issueCertificate(await loginAs(app, t.adminB.email), {
      recipient: { fullName: 'Bo', email: 'bo@example.com' },
    });
    const bRec = (await prisma.certificate.findUniqueOrThrow({ where: { id: bCert.id } }))
      .recipientId;
    expect(
      (await a.post(`/api/badges/${badge.id}/awards`).send({ recipientIds: [bRec] })).status,
    ).toBe(400);
    // Pending certificates cannot back a badge
    await prisma.certificate.update({ where: { id: cert.id }, data: { status: 'PENDING' } });
    expect(
      (
        await a
          .post(`/api/badges/${badge.id}/awards`)
          .send({ recipientIds: [cert.recipientId], certificateId: cert.id })
      ).status,
    ).toBe(409);
  });

  it('revokes once, and handles expiry and a revoked linked certificate', async () => {
    const { a, cert, badge } = await setup();
    const day = await prisma.badgeDefinition.update({
      where: { id: badge.id },
      data: { validityDays: 30 },
    });
    expect(day.validityDays).toBe(30);
    const { body } = await a
      .post(`/api/badges/${badge.id}/awards`)
      .send({ recipientIds: [cert.recipientId], certificateId: cert.id });
    const award = body.awarded[0];
    expect(new Date(award.expiresAt).getTime()).toBeGreaterThan(Date.now() + 29 * 86_400_000);
    const view = () => agent(app).get(`/api/public/badges/${award.verifyId}`);

    await prisma.badgeAward.update({
      where: { id: award.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect((await view()).body).toMatchObject({ state: 'expired' });
    await prisma.badgeAward.update({ where: { id: award.id }, data: { expiresAt: null } });

    await revoke(cert.id);
    expect((await view()).body).toMatchObject({
      state: 'revoked',
      stateReason: expect.stringContaining('certificate'),
    });
    await prisma.certificate.update({
      where: { id: cert.id },
      data: { status: 'ISSUED', revokedAt: null, revokedById: null, revocationReason: null },
    });
    expect((await view()).body.state).toBe('active');

    expect(
      (await a.post(`/api/badges/awards/${award.id}/revoke`).send({ reason: 'x' })).status,
    ).toBe(400);
    const issuer = await loginAs(app, t.issuerA.email);
    expect(
      (await issuer.post(`/api/badges/awards/${award.id}/revoke`).send({ reason: 'Not allowed' }))
        .status,
    ).toBe(403);
    const b = await loginAs(app, t.adminB.email);
    expect(
      (await b.post(`/api/badges/awards/${award.id}/revoke`).send({ reason: 'Cross tenant' }))
        .status,
    ).toBe(404);
    const revoked = await a
      .post(`/api/badges/awards/${award.id}/revoke`)
      .send({ reason: 'Plagiarism found' });
    expect(revoked.status, revoked.text).toBe(200);
    expect(revoked.body.state).toBe('revoked');
    expect(
      (await a.post(`/api/badges/awards/${award.id}/revoke`).send({ reason: 'Again please' }))
        .status,
    ).toBe(409);
    expect((await view()).body).toMatchObject({
      state: 'revoked',
      stateReason: 'Revoked by the issuing institution',
    });
    expect(
      await prisma.auditLog.count({
        where: { action: { in: ['BADGE_AWARDED', 'BADGE_REVOKED'] } },
      }),
    ).toBe(2);
  });

  it('edits to a badge never change an award that was already made', async () => {
    const { a, cert, badge } = await setup();
    const award = (
      await a.post(`/api/badges/${badge.id}/awards`).send({ recipientIds: [cert.recipientId] })
    ).body.awarded[0];
    await a
      .patch(`/api/badges/${badge.id}`)
      .send({ name: 'Renamed', criteria: 'Completely different criteria.' });
    const pub = (await agent(app).get(`/api/public/badges/${award.verifyId}`)).body;
    expect(pub.name).toBe('Cloud Security');
    expect(pub.criteria).toContain('final assessment');
    // Archived badges cannot be awarded
    await a.patch(`/api/badges/${badge.id}`).send({ status: 'ARCHIVED' });
    expect(
      (await a.post(`/api/badges/${badge.id}/awards`).send({ recipientIds: [cert.recipientId] }))
        .status,
    ).toBe(409);
  });

  it('shows a student only their own badges and requires explicit consent, never for demo or inactive badges', async () => {
    const { a, cert, badge } = await setup();
    const award = (
      await a.post(`/api/badges/${badge.id}/awards`).send({ recipientIds: [cert.recipientId] })
    ).body.awarded[0];
    const s = agent(app);
    const reg = await s
      .post('/api/auth/student/register')
      .send({ name: 'Priya', email: `st${++n}@example.com`, password: PASSWORD });
    expect((await s.get('/api/student/badges')).body.data).toEqual([]);
    expect((await s.get(`/api/student/badges/${award.id}`)).status).toBe(404);
    expect(
      (await s.put(`/api/student/badges/${award.id}/share-consent`).send({ consent: true })).status,
    ).toBe(404);

    await prisma.recipient.update({
      where: { id: cert.recipientId },
      data: { userId: reg.body.user.id, claimedAt: new Date() },
    });
    const list = (await s.get('/api/student/badges')).body.data;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ name: 'Cloud Security', shareConsent: false, canShare: false });
    expect(JSON.stringify(list)).not.toContain('priya@example.com');

    const on = await s.put(`/api/student/badges/${award.id}/share-consent`).send({ consent: true });
    expect(on.body).toMatchObject({ shareConsent: true, canShare: true });
    expect(
      (await s.put(`/api/student/badges/${award.id}/share-consent`).send({ consent: 'yes' }))
        .status,
    ).toBe(400);
    expect((await a.get('/api/student/badges')).status).toBe(403);

    // A suspended institution cannot be used for promotion, even with consent already given
    await prisma.institution.update({ where: { id: t.instA.id }, data: { status: 'SUSPENDED' } });
    expect((await s.get(`/api/student/badges/${award.id}`)).body).toMatchObject({
      canShare: false,
      institution: { verified: false },
    });
    expect(
      (await s.put(`/api/student/badges/${award.id}/share-consent`).send({ consent: true })).status,
    ).toBe(409);
    await prisma.institution.update({ where: { id: t.instA.id }, data: { status: 'APPROVED' } });

    // Revocation withdraws sharing
    await a.post(`/api/badges/awards/${award.id}/revoke`).send({ reason: 'Policy breach' });
    const after = (await s.get(`/api/student/badges/${award.id}`)).body;
    expect(after).toMatchObject({ state: 'revoked', canShare: false, shareConsent: false });
    expect(
      (await s.put(`/api/student/badges/${award.id}/share-consent`).send({ consent: true })).status,
    ).toBe(409);

    // Demo institutions: promotion refused
    await prisma.institution.update({ where: { id: t.instA.id }, data: { isDemo: true } });
    const b2 = await prisma.badgeDefinition.create({
      data: { ...badgeBody('Demo skill'), institutionId: t.instA.id, createdById: t.adminA.id },
    });
    const demoAward = await prisma.badgeAward.create({
      data: {
        verifyId: 'BG-DEMO-DEMO-DEMO-DEMO',
        badgeId: b2.id,
        institutionId: t.instA.id,
        recipientId: cert.recipientId,
        snapshot: { ...badgeBody('Demo skill'), imageAssetId: null },
        awardedById: t.adminA.id,
      },
    });
    const demo = await s
      .put(`/api/student/badges/${demoAward.id}/share-consent`)
      .send({ consent: true });
    expect(demo.status).toBe(409);
    const pub = await agent(app).get('/api/public/badges/BG-DEMO-DEMO-DEMO-DEMO');
    expect(pub.body).toMatchObject({ demo: true, institution: { isDemo: true } });
  });
});
