import { certificateDataHash, CERTIFICATE_CODE_REGEX, sha256Bytes } from '@certichain/shared';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  certificateInput,
  createInstitution,
  createUser,
  isoDate,
  issueCertificate,
  loginAs,
  makeApp,
  prisma,
  resetDb,
  seedTenants,
} from './helpers';

const app = makeApp();
let t: Awaited<ReturnType<typeof seedTenants>>;

beforeEach(async () => {
  await resetDb();
  t = await seedTenants();
});

const binary = (res: request.Response) => Buffer.from(res.body as Buffer);

describe('POST /api/certificates', () => {
  it('issues a certificate: unique id, hashes, stored PDF, queued anchoring, audit', async () => {
    const a = await loginAs(app, t.issuerA.email);
    const res = await a.post('/api/certificates').send(
      certificateInput({
        recipient: { fullName: 'Grace Hopper', email: 'Grace@Example.com', externalRef: 'STU-9' },
        description: 'Completed with distinction',
        grade: 'A+',
        expiryDate: isoDate(365),
      }),
    );
    expect(res.status).toBe(201);
    const c = res.body;
    expect(c.code).toMatch(CERTIFICATE_CODE_REGEX);
    expect(c).toMatchObject({
      status: 'PENDING', // never "issued" until the chain confirms
      recipientName: 'Grace Hopper',
      grade: 'A+',
      expired: false,
      pdfReady: true,
      recipient: { email: 'grace@example.com', externalRef: 'STU-9' },
      issuedBy: { id: t.issuerA.id },
      verifyUrl: `http://localhost:5173/verify/${c.code}`,
    });
    expect(c.blockchain).toMatchObject({ txHash: null, anchoredAt: null });
    expect(c.anchoring).toMatchObject({ type: 'ISSUE', status: 'QUEUED' });

    // data hash is reproducible from the stored fields and salt
    const row = await prisma.certificate.findUniqueOrThrow({ where: { id: c.id } });
    expect(row.dataHash).toBe(
      certificateDataHash({
        code: c.code,
        institutionId: t.instA.id,
        recipientName: c.recipientName,
        title: c.title,
        description: c.description,
        grade: c.grade,
        issueDate: c.issueDate,
        expiryDate: c.expiryDate,
        salt: row.salt,
      }),
    );

    // file hash matches the exact bytes served for download
    const pdf = await a.get(`/api/certificates/${c.id}/pdf`).buffer(true);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-disposition']).toBe(`attachment; filename="${c.code}.pdf"`);
    expect(sha256Bytes(binary(pdf))).toBe(c.blockchain.fileHash);

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'CERTIFICATE_ISSUED' },
    });
    expect(audit).toMatchObject({
      actorUserId: t.issuerA.id,
      institutionId: t.instA.id,
      entityId: c.id,
    });
    expect(await prisma.auditLog.count({ where: { action: 'RECIPIENT_CREATED' } })).toBe(1);
  });

  it('accepts an existing recipient by id and rejects a mismatching inline name', async () => {
    const a = await loginAs(app, t.adminA.email);
    const r = await a
      .post('/api/recipients')
      .send({ fullName: 'Alan Turing', email: 'alan@example.com' });
    const byId = await a
      .post('/api/certificates')
      .send({ recipientId: r.body.id, title: 'Cryptanalysis', issueDate: isoDate(-3) });
    expect(byId.status).toBe(201);
    expect(byId.body.recipientName).toBe('Alan Turing');

    const sameName = await a.post('/api/certificates').send(
      certificateInput({
        recipient: { fullName: 'alan turing', email: 'alan@example.com' },
        title: 'Computability',
      }),
    );
    expect(sameName.status).toBe(201);
    expect(sameName.body.recipient.id).toBe(r.body.id);

    const mismatch = await a
      .post('/api/certificates')
      .send(
        certificateInput({ recipient: { fullName: 'Someone Else', email: 'alan@example.com' } }),
      );
    expect(mismatch.status).toBe(409);
    expect(mismatch.body.error.code).toBe('RECIPIENT_NAME_MISMATCH');
  });

  it('prevents duplicate issuance (same recipient, title and issue date)', async () => {
    const a = await loginAs(app, t.adminA.email);
    const first = await issueCertificate(a);
    const dup = await a
      .post('/api/certificates')
      .send(certificateInput({ title: 'advanced compiler DESIGN' }));
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('DUPLICATE_CERTIFICATE');
    expect(dup.body.error.message).toContain(first.code);

    // Concurrent duplicates: the database unique index lets exactly one through
    const results = await Promise.all(
      [1, 2, 3].map(() =>
        a.post('/api/certificates').send(certificateInput({ title: 'Race Condition 101' })),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    expect(await prisma.certificate.count()).toBe(2);
  });

  it('validates input', async () => {
    const a = await loginAs(app, t.adminA.email);
    const cases: [Record<string, unknown>, string][] = [
      [{ issueDate: isoDate(2) }, 'issueDate'],
      [{ issueDate: '2026-02-30' }, 'issueDate'],
      [{ expiryDate: isoDate(-5), issueDate: isoDate(-1) }, 'expiryDate'],
      [{ title: 'ab' }, 'title'],
      [{ title: '学位证书' }, 'title'],
      [{ recipient: undefined }, 'recipientId'],
      [{ recipientId: '00000000-0000-4000-8000-000000000001' }, 'recipientId'], // both given
      [{ grade: 'x'.repeat(51) }, 'grade'],
    ];
    for (const [overrides, path] of cases) {
      const res = await a.post('/api/certificates').send(certificateInput(overrides));
      expect(res.status, JSON.stringify(overrides)).toBe(400);
      expect(res.body.error.details.map((d: { path: string }) => d.path)).toContain(path);
    }
    const missingRecipient = await a.post('/api/certificates').send(
      certificateInput({
        recipient: undefined,
        recipientId: '00000000-0000-4000-8000-000000000999',
      }),
    );
    expect(missingRecipient.status).toBe(404);
    const otherTemplate = await a
      .post('/api/certificates')
      .send(certificateInput({ templateId: '00000000-0000-4000-8000-000000000999' }));
    expect(otherTemplate.status).toBe(404);
    expect(await prisma.certificate.count()).toBe(0);
  });

  it('requires an approved institution and an institution role', async () => {
    const pending = await createInstitution({ status: 'PENDING' });
    const admin = await createUser({ role: 'INSTITUTION_ADMIN', institutionId: pending.id });
    const p = await loginAs(app, admin.email);
    const res = await p.post('/api/certificates').send(certificateInput());
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('INSTITUTION_NOT_APPROVED');

    const platform = await loginAs(app, t.platformAdmin.email);
    expect((await platform.post('/api/certificates').send(certificateInput())).status).toBe(403);
    expect((await request(app).get('/api/certificates')).status).toBe(401);
  });
});

describe('tenant isolation', () => {
  it('another institution can never read, download, revoke or reissue a certificate', async () => {
    const a = await loginAs(app, t.adminA.email);
    const b = await loginAs(app, t.adminB.email);
    const c = await issueCertificate(a);

    expect((await b.get(`/api/certificates/${c.id}`)).status).toBe(404);
    expect((await b.get(`/api/certificates/${c.id}/pdf`)).status).toBe(404);
    expect(
      (await b.post(`/api/certificates/${c.id}/revoke`).send({ reason: 'Not ours at all' })).status,
    ).toBe(404);
    expect(
      (await b.post(`/api/certificates/${c.id}/reissue`).send({ reason: 'Not ours at all' }))
        .status,
    ).toBe(404);
    expect((await b.post(`/api/certificates/${c.id}/retry-anchor`)).status).toBe(404);
    expect((await b.get(`/api/certificates?search=${c.code}`)).body.total).toBe(0);
    expect((await b.get(`/api/certificates?recipientId=${c.recipient.id}`)).body.total).toBe(0);
    expect((await prisma.certificate.findUniqueOrThrow({ where: { id: c.id } })).status).toBe(
      'PENDING',
    );
  });
});

describe('GET /api/certificates', () => {
  async function seedList() {
    const a = await loginAs(app, t.adminA.email);
    const ada = await issueCertificate(a, {
      recipient: { fullName: 'Ada Lovelace', email: 'ada@example.com' },
      title: 'Analytical Engines',
      issueDate: isoDate(-30),
      expiryDate: isoDate(-2),
    });
    const alan = await issueCertificate(a, {
      recipient: { fullName: 'Alan Turing', email: 'alan@example.com' },
      title: 'Computability',
      issueDate: isoDate(-20),
      expiryDate: isoDate(10),
    });
    const grace = await issueCertificate(a, {
      recipient: { fullName: 'Grace Hopper', email: 'grace@example.com' },
      title: 'Compilers',
      issueDate: isoDate(-10),
    });
    await a.post(`/api/certificates/${grace.id}/revoke`).send({ reason: 'Issued in error' });
    return { a, ada, alan, grace };
  }

  it('filters by status and expiry, searches, sorts and paginates', async () => {
    const { a, ada, alan, grace } = await seedList();
    const codes = (res: request.Response) => res.body.data.map((c: { code: string }) => c.code);

    expect(codes(await a.get('/api/certificates?status=REVOKED'))).toEqual([grace.code]);
    expect(codes(await a.get('/api/certificates?expiry=EXPIRED'))).toEqual([ada.code]);
    expect(codes(await a.get('/api/certificates?expiry=EXPIRING_SOON'))).toEqual([alan.code]);
    expect(codes(await a.get('/api/certificates?expiry=NO_EXPIRY'))).toEqual([grace.code]);
    expect((await a.get('/api/certificates?expiry=NOT_EXPIRED')).body.total).toBe(2);

    expect(codes(await a.get(`/api/certificates?search=${ada.code.toLowerCase()}`))).toEqual([
      ada.code,
    ]);
    expect(codes(await a.get('/api/certificates?search=turing'))).toEqual([alan.code]);
    expect(codes(await a.get('/api/certificates?search=grace@'))).toEqual([grace.code]);
    expect(codes(await a.get('/api/certificates?search=compil'))).toEqual([grace.code]);

    expect(codes(await a.get('/api/certificates?sort=issueDate&order=asc'))).toEqual([
      ada.code,
      alan.code,
      grace.code,
    ]);
    expect(codes(await a.get('/api/certificates?sort=recipientName&order=desc'))).toEqual([
      grace.code,
      alan.code,
      ada.code,
    ]);
    expect(
      codes(await a.get(`/api/certificates?issuedFrom=${isoDate(-25)}&issuedTo=${isoDate(-15)}`)),
    ).toEqual([alan.code]);

    const page = await a.get('/api/certificates?pageSize=2&page=2&sort=issueDate&order=asc');
    expect(page.body).toMatchObject({ total: 3, page: 2, pageSize: 2 });
    expect(codes(page)).toEqual([grace.code]);

    const expiredItem = (await a.get(`/api/certificates/${ada.id}`)).body;
    expect(expiredItem.expired).toBe(true);
    expect((await a.get(`/api/certificates/${alan.id}`)).body.expiringSoon).toBe(true);
  });

  it('rejects invalid query parameters', async () => {
    const a = await loginAs(app, t.adminA.email);
    for (const q of [
      'status=ACTIVE',
      'expiry=SOON',
      'sort=password',
      'issuedFrom=yesterday',
      'pageSize=1000',
    ]) {
      expect((await a.get(`/api/certificates?${q}`)).status, q).toBe(400);
    }
  });
});

describe('revocation', () => {
  it('admins revoke with a mandatory reason; anchoring job and audit are created', async () => {
    const a = await loginAs(app, t.adminA.email);
    const c = await issueCertificate(a);

    expect((await a.post(`/api/certificates/${c.id}/revoke`).send({})).status).toBe(400);
    expect((await a.post(`/api/certificates/${c.id}/revoke`).send({ reason: 'bad' })).status).toBe(
      400,
    );

    const res = await a
      .post(`/api/certificates/${c.id}/revoke`)
      .send({ reason: 'Academic misconduct' });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('REVOKED');
    expect(res.body.revocation).toMatchObject({
      reason: 'Academic misconduct',
      revokedBy: { id: t.adminA.id },
      confirmedAt: null,
    });
    expect(
      await prisma.blockchainJob.count({
        where: { type: 'REVOKE', certificateIds: { has: c.id } },
      }),
    ).toBe(1);

    const again = await a
      .post(`/api/certificates/${c.id}/revoke`)
      .send({ reason: 'Academic misconduct' });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('ALREADY_REVOKED');

    const log = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'CERTIFICATE_REVOKED' },
    });
    expect(log.metadata).toMatchObject({
      code: c.code,
      reason: 'Academic misconduct',
      previousStatus: 'PENDING',
    });
  });

  it('issuers cannot revoke, and concurrent revokes succeed only once', async () => {
    const a = await loginAs(app, t.adminA.email);
    const issuer = await loginAs(app, t.issuerA.email);
    const c = await issueCertificate(a);
    expect(
      (await issuer.post(`/api/certificates/${c.id}/revoke`).send({ reason: 'Not allowed here' }))
        .status,
    ).toBe(403);

    const results = await Promise.all(
      [1, 2].map(() =>
        a.post(`/api/certificates/${c.id}/revoke`).send({ reason: 'Duplicate request' }),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await prisma.auditLog.count({ where: { action: 'CERTIFICATE_REVOKED' } })).toBe(1);
  });

  it('a revoked certificate no longer blocks issuing the same certificate again', async () => {
    const a = await loginAs(app, t.adminA.email);
    const c = await issueCertificate(a);
    await a.post(`/api/certificates/${c.id}/revoke`).send({ reason: 'Wrong template used' });
    expect((await a.post('/api/certificates').send(certificateInput())).status).toBe(201);
  });
});

describe('reissue', () => {
  it('revokes the original and issues a linked, corrected certificate', async () => {
    const a = await loginAs(app, t.adminA.email);
    const original = await issueCertificate(a, { grade: 'B' });

    const res = await a.post(`/api/certificates/${original.id}/reissue`).send({
      reason: 'Grade corrected after appeal',
      grade: 'A',
      recipientName: 'Grace B. Hopper',
    });
    expect(res.status).toBe(201);
    const next = res.body;
    expect(next.code).not.toBe(original.code);
    expect(next).toMatchObject({
      status: 'PENDING',
      grade: 'A',
      recipientName: 'Grace B. Hopper',
      title: original.title,
      issueDate: original.issueDate,
      replaces: { id: original.id, code: original.code },
    });
    expect(next.blockchain.fileHash).not.toBe(original.blockchain.fileHash);

    const old = (await a.get(`/api/certificates/${original.id}`)).body;
    expect(old.status).toBe('REVOKED');
    expect(old.revocation.reason).toBe(`Reissued as ${next.code}: Grade corrected after appeal`);
    expect(old.replacedBy).toEqual({ id: next.id, code: next.code });

    const actions = (await prisma.auditLog.findMany({ select: { action: true } })).map(
      (l) => l.action,
    );
    expect(actions).toEqual(
      expect.arrayContaining(['CERTIFICATE_REVOKED', 'CERTIFICATE_REISSUED']),
    );
  });

  it('a certificate can only be reissued once, even concurrently', async () => {
    const a = await loginAs(app, t.adminA.email);
    const c = await issueCertificate(a);
    const results = await Promise.all(
      [1, 2].map(() =>
        a.post(`/api/certificates/${c.id}/reissue`).send({ reason: 'Typo in the title' }),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await prisma.certificate.count({ where: { replacesCertificateId: c.id } })).toBe(1);

    const again = await a
      .post(`/api/certificates/${c.id}/reissue`)
      .send({ reason: 'Typo in the title' });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('ALREADY_REISSUED');
  });

  it('can reissue an already-revoked certificate without revoking it twice', async () => {
    const a = await loginAs(app, t.adminA.email);
    const c = await issueCertificate(a);
    await a.post(`/api/certificates/${c.id}/revoke`).send({ reason: 'Wrong spelling of name' });
    const res = await a
      .post(`/api/certificates/${c.id}/reissue`)
      .send({ reason: 'Corrected spelling', recipientName: 'Grace Hopper Jr' });
    expect(res.status).toBe(201);
    expect(await prisma.auditLog.count({ where: { action: 'CERTIFICATE_REVOKED' } })).toBe(1);
    const old = await prisma.certificate.findUniqueOrThrow({ where: { id: c.id } });
    expect(old.revocationReason).toBe('Wrong spelling of name');
  });

  it('validates corrections and restricts reissue to admins', async () => {
    const a = await loginAs(app, t.adminA.email);
    const issuer = await loginAs(app, t.issuerA.email);
    const c = await issueCertificate(a, { issueDate: isoDate(-10) });
    expect(
      (await issuer.post(`/api/certificates/${c.id}/reissue`).send({ reason: 'Fix the grade' }))
        .status,
    ).toBe(403);
    expect((await a.post(`/api/certificates/${c.id}/reissue`).send({})).status).toBe(400);
    const badDates = await a
      .post(`/api/certificates/${c.id}/reissue`)
      .send({ reason: 'Fix dates', expiryDate: isoDate(-20) });
    expect(badDates.status).toBe(409);
    expect((await prisma.certificate.findUniqueOrThrow({ where: { id: c.id } })).status).toBe(
      'PENDING',
    );
  });
});

describe('retry anchoring', () => {
  it('only FAILED certificates can be retried, by admins', async () => {
    const a = await loginAs(app, t.adminA.email);
    const issuer = await loginAs(app, t.issuerA.email);
    const c = await issueCertificate(a);
    const res = await a.post(`/api/certificates/${c.id}/retry-anchor`);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('NOT_FAILED');

    await prisma.certificate.update({ where: { id: c.id }, data: { status: 'FAILED' } });
    expect((await issuer.post(`/api/certificates/${c.id}/retry-anchor`)).status).toBe(403);
    const ok = await a.post(`/api/certificates/${c.id}/retry-anchor`);
    expect(ok.status).toBe(200);
    expect(ok.body.status).toBe('PENDING');
    expect(
      await prisma.blockchainJob.count({ where: { certificateIds: { has: c.id }, type: 'ISSUE' } }),
    ).toBe(2);
    expect(await prisma.auditLog.count({ where: { action: 'CERTIFICATE_ANCHOR_RETRIED' } })).toBe(
      1,
    );
  });
});
