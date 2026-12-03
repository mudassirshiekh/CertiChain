import { createHmac } from 'node:crypto';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { envSchema } from '../src/config/env';
import {
  hashVerifierIp,
  normalizeIp,
  rateLimitKey,
  serializeRequestForLog,
} from '../src/lib/privacy';
import {
  NO_MATCH_MESSAGE,
  purgeExpiredVerifierIpHashes,
} from '../src/modules/verification/verification.service';
import {
  isoDate,
  issueCertificate,
  loginAs,
  makeApp,
  prisma,
  resetDb,
  seedTenants,
  reclassifyForTest,
} from './helpers';

const app = makeApp();
const SECRET = process.env.VERIFICATION_IP_HMAC_SECRET!;
const expectedIpHash = (ip: string) =>
  createHmac('sha256', SECRET).update(`verification-ip:v1\0${ip}`).digest('hex');

let t: Awaited<ReturnType<typeof seedTenants>>;

beforeEach(async () => {
  await resetDb();
  t = await seedTenants();
});

/** Issues a certificate through the API with every private field filled in. */
async function issue(overrides: Record<string, unknown> = {}) {
  const a = await loginAs(app, t.adminA.email);
  const c = await issueCertificate(a, {
    recipient: {
      fullName: 'Grace Hopper',
      email: 'grace.private@example.com',
      externalRef: 'STU-4242',
    },
    description: 'Private remarks about the student',
    grade: 'A+ (97%)',
    ...overrides,
  });
  return { a, c };
}

/** Simulates the worker confirming the anchoring transaction (anchoring itself is tested elsewhere). */
async function anchor(id: string) {
  await prisma.certificate.update({
    where: { id },
    data: {
      status: 'ISSUED',
      anchoredAt: new Date(),
      txHash: `0x${'ab'.repeat(32)}`,
      blockNumber: 7n,
      chainId: 31337,
      contractAddress: '0x5fbdb2315678afecb367f032d93f642f64180aa3',
    },
  });
}

const byCode = (code: string, ip = '203.0.113.7') =>
  request(app).get(`/api/public/verify/certificates/${code}`).set('X-Forwarded-For', ip);
const byFile = (hash: string, ip = '203.0.113.7') =>
  request(app).get(`/api/public/verify/files/${hash}`).set('X-Forwarded-For', ip);

describe('GET /api/public/verify/certificates/:code', () => {
  it('returns exactly the allowlisted fields for an anchored certificate', async () => {
    const { c } = await issue({ expiryDate: isoDate(365) });
    await anchor(c.id);

    const res = await byCode(c.code);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(Object.keys(res.body)).toEqual(['certificate']);
    expect(Object.keys(res.body.certificate).sort()).toEqual(
      [
        'code',
        'demo',
        'expiryDate',
        'institutionName',
        'institutionSlug',
        'institutionStanding',
        'issueDate',
        'recipientName',
        'registry',
        'status',
        'title',
      ].sort(),
    );
    expect(res.body.certificate).toEqual({
      code: c.code,
      status: 'VALID',
      recipientName: 'Grace Hopper',
      title: 'Advanced Compiler Design',
      institutionName: 'Alpha University',
      institutionSlug: null,
      institutionStanding: 'VERIFIED',
      demo: false,
      registry: { chainId: 31337, address: '0x5fbdb2315678afecb367f032d93f642f64180aa3' },
      issueDate: isoDate(-1),
      expiryDate: isoDate(365),
    });

    // Nothing private appears anywhere in the response
    for (const secret of [
      'grace.private@example.com',
      'STU-4242',
      'A+ (97%)',
      'Private remarks',
      c.id,
      c.recipient.id,
      t.instA.id,
      t.adminA.id,
      c.blockchain.dataHash,
    ]) {
      expect(res.text).not.toContain(secret);
    }
  });

  it('reports the institution’s current standing, on both ID and file lookups', async () => {
    const { c } = await issue();
    await anchor(c.id);
    for (const [data, standing] of [
      [{ onchainSuspended: true }, 'SUSPENDED'],
      [{ onchainSuspended: false, status: 'SUSPENDED' }, 'SUSPENDED'],
      [{ status: 'PENDING' }, 'PENDING'],
      [{ status: 'APPROVED', isDemo: true }, 'DEMO'],
      [{ isDemo: false }, 'VERIFIED'],
    ] as const) {
      if ('isDemo' in data) await reclassifyForTest(t.instA.id, data);
      else await prisma.institution.update({ where: { id: t.instA.id }, data });
      const res = await byCode(c.code);
      expect(res.body.certificate.institutionStanding, standing).toBe(standing);
    }
    const row = await prisma.certificate.update({
      where: { id: c.id },
      data: { fileHash: `0x${'12'.repeat(32)}` },
    });
    expect((await byFile(row.fileHash!)).body.certificate.institutionStanding).toBe('VERIFIED');
  });

  it('normalises the ID (case, whitespace) like the rest of the app', async () => {
    const { c } = await issue();
    await anchor(c.id);
    const res = await byCode(encodeURIComponent(` ${c.code.toLowerCase()} `));
    expect(res.status).toBe(200);
    expect(res.body.certificate.code).toBe(c.code);
  });

  it('reports expiry from the date, without changing the stored status', async () => {
    const { c } = await issue();
    await anchor(c.id);
    await prisma.certificate.update({
      where: { id: c.id },
      data: {
        issueDate: new Date(`${isoDate(-30)}T00:00:00Z`),
        expiryDate: new Date(`${isoDate(-1)}T00:00:00Z`),
      },
    });
    const res = await byCode(c.code);
    expect(res.body.certificate.status).toBe('EXPIRED');
    expect(res.body.certificate.expiryDate).toBe(isoDate(-1));
  });

  it('reports revocation (taking precedence over expiry) without the reason or who revoked', async () => {
    const { a, c } = await issue({ expiryDate: isoDate(10) });
    await anchor(c.id);
    const revoke = await a
      .post(`/api/certificates/${c.id}/revoke`)
      .send({ reason: 'Academic misconduct finding' });
    expect(revoke.status).toBe(200);
    // Also expired: revocation must still win
    await prisma.certificate.update({
      where: { id: c.id },
      data: {
        issueDate: new Date(`${isoDate(-5)}T00:00:00Z`),
        expiryDate: new Date(`${isoDate(-1)}T00:00:00Z`),
      },
    });

    const res = await byCode(c.code);
    expect(res.status).toBe(200);
    expect(res.body.certificate.status).toBe('REVOKED');
    expect(res.text).not.toContain('misconduct');
    expect(res.text).not.toContain('Alice Admin');
  });

  it('works without a session and ignores one if present', async () => {
    const { c } = await issue();
    await anchor(c.id);
    const otherTenant = await loginAs(app, t.adminB.email);
    const signedIn = await otherTenant.get(`/api/public/verify/certificates/${c.code}`);
    const anonymous = await byCode(c.code);
    expect(signedIn.status).toBe(200);
    expect(signedIn.body).toEqual(anonymous.body);
  });

  it('rejects malformed IDs without looking anything up', async () => {
    const res = await byCode('CC-NOT-VALID');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(await prisma.verificationEvent.count()).toBe(0);
  });
});

describe('GET /api/public/verify/files/:fileHash', () => {
  it('finds a certificate by its PDF fingerprint (any hex case) with the same allowlisted body', async () => {
    const { c } = await issue();
    await anchor(c.id);
    const viaFile = await byFile(c.blockchain.fileHash.toUpperCase().replace('0X', '0x'));
    const viaCode = await byCode(c.code);
    expect(viaFile.status).toBe(200);
    expect(viaFile.headers['cache-control']).toBe('no-store');
    expect(viaFile.body).toEqual(viaCode.body);
  });

  it('rejects malformed fingerprints', async () => {
    for (const bad of ['0x1234', `${'ab'.repeat(32)}`, `0x${'zz'.repeat(32)}`]) {
      expect((await byFile(bad)).status).toBe(400);
    }
    expect(await prisma.verificationEvent.count()).toBe(0);
  });
});

describe('indistinguishable non-matches', () => {
  it('unknown, pending, failed, revoked-before-anchoring and tampered lookups look identical', async () => {
    const pending = (await issue()).c;
    const failed = (await issue({ recipient: { fullName: 'Failed One', email: 'f@example.com' } }))
      .c;
    await prisma.certificate.update({ where: { id: failed.id }, data: { status: 'FAILED' } });
    const { a, c: revokedEarly } = await issue({
      recipient: { fullName: 'Early Revoked', email: 'e@example.com' },
    });
    await a.post(`/api/certificates/${revokedEarly.id}/revoke`).send({ reason: 'Issued in error' });
    const tamperedHash = `0x${'0'.repeat(63)}1`;

    const responses = [
      await byCode('CC-ZZZZ-ZZZZ-ZZZZ-ZZZZ'),
      await byCode(pending.code),
      await byCode(failed.code),
      await byCode(revokedEarly.code),
      await byFile(pending.blockchain.fileHash),
      await byFile(tamperedHash),
    ];
    const shape = (r: request.Response) => ({
      status: r.status,
      body: r.text,
      type: r.headers['content-type'],
      length: r.headers['content-length'],
      cache: r.headers['cache-control'],
    });
    const first = shape(responses[0]!);
    expect(first.status).toBe(404);
    expect(JSON.parse(first.body)).toEqual({
      error: { code: 'NOT_FOUND', message: NO_MATCH_MESSAGE },
    });
    for (const r of responses) expect(shape(r)).toEqual(first);
  });
});

describe('verification events', () => {
  it('records one server-decided event per lookup, with a keyed IP hash and never the raw IP', async () => {
    const { a, c: valid } = await issue();
    await anchor(valid.id);
    const { c: revoked } = await issue({
      recipient: { fullName: 'Rev Oked', email: 'r@example.com' },
    });
    await anchor(revoked.id);
    await a.post(`/api/certificates/${revoked.id}/revoke`).send({ reason: 'Issued in error' });
    const { c: pending } = await issue({
      recipient: { fullName: 'Pen Ding', email: 'p@example.com' },
    });
    const auditBefore = await prisma.auditLog.count();

    await byCode(valid.code, '203.0.113.7');
    await request(app)
      .get(`/api/public/verify/certificates/${valid.code}?via=qr`)
      .set('X-Forwarded-For', '203.0.113.7');
    await byFile(valid.blockchain.fileHash, '198.51.100.20');
    await byCode(revoked.code, '2001:db8::1');
    await byCode(pending.code, '203.0.113.7');
    await byCode('CC-ZZZZ-ZZZZ-ZZZZ-ZZZZ', '203.0.113.7');

    const events = await prisma.verificationEvent.findMany({ orderBy: { createdAt: 'asc' } });
    expect(events.map((e) => [e.certificateId, e.method, e.result, e.ipHash])).toEqual([
      [valid.id, 'ID', 'VALID', expectedIpHash('203.0.113.7')],
      [valid.id, 'QR', 'VALID', expectedIpHash('203.0.113.7')],
      [valid.id, 'UPLOAD', 'VALID', expectedIpHash('198.51.100.20')],
      [revoked.id, 'ID', 'REVOKED', expectedIpHash('2001:db8::1')],
      [pending.id, 'ID', 'PENDING', expectedIpHash('203.0.113.7')],
      [null, 'ID', 'NOT_FOUND', expectedIpHash('203.0.113.7')],
    ]);

    // No raw address stored anywhere: not in events, and public lookups write no audit entries
    const dump = JSON.stringify(events);
    for (const ip of ['203.0.113.7', '198.51.100.20', '2001:db8::1'])
      expect(dump).not.toContain(ip);
    expect(await prisma.auditLog.count()).toBe(auditBefore);
  });

  it('ignores any client-supplied result or method', async () => {
    const { c } = await issue();
    await request(app)
      .get(`/api/public/verify/certificates/${c.code}?result=VALID&method=UPLOAD`)
      .set('X-Forwarded-For', '203.0.113.7');
    const [event] = await prisma.verificationEvent.findMany();
    expect(event).toMatchObject({ method: 'ID', result: 'PENDING' });
  });

  it('erases IP hashes after 90 days and keeps the anonymous event', async () => {
    const day = 86_400_000;
    const now = new Date();
    const old = await prisma.verificationEvent.create({
      data: {
        method: 'ID',
        result: 'NOT_FOUND',
        ipHash: 'a'.repeat(64),
        createdAt: new Date(now.getTime() - 91 * day),
      },
    });
    const recent = await prisma.verificationEvent.create({
      data: {
        method: 'ID',
        result: 'NOT_FOUND',
        ipHash: 'b'.repeat(64),
        createdAt: new Date(now.getTime() - 89 * day),
      },
    });

    expect(await purgeExpiredVerifierIpHashes(now)).toBe(1);
    expect(await prisma.verificationEvent.findUnique({ where: { id: old.id } })).toMatchObject({
      ipHash: null,
      result: 'NOT_FOUND',
    });
    expect(await prisma.verificationEvent.findUnique({ where: { id: recent.id } })).toMatchObject({
      ipHash: 'b'.repeat(64),
    });
    expect(await purgeExpiredVerifierIpHashes(now)).toBe(0);
  });
});

describe('rate limiting', () => {
  it('limits each client separately, independently of the general API limit', async () => {
    const limited = makeApp({ rateLimit: { publicVerifyPerMinute: 2, apiPerMinute: 1 } });
    const hit = (ip: string) =>
      request(limited)
        .get('/api/public/verify/certificates/CC-ZZZZ-ZZZZ-ZZZZ-ZZZZ')
        .set('X-Forwarded-For', ip);

    expect((await hit('203.0.113.7')).status).toBe(404);
    expect((await hit('203.0.113.7')).status).toBe(404);
    const blocked = await hit('203.0.113.7');
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
    // A different client still gets through
    expect((await hit('198.51.100.20')).status).toBe(404);
    // Blocked requests are not counted as verifications
    expect(await prisma.verificationEvent.count()).toBe(3);
  });
});

describe('privacy helpers', () => {
  it('normalises IPv4-mapped IPv6 and rejects non-addresses', () => {
    expect(normalizeIp('::ffff:203.0.113.7')).toBe('203.0.113.7');
    expect(normalizeIp('2001:DB8::1')).toBe('2001:db8::1');
    expect(normalizeIp('not-an-ip')).toBeNull();
    expect(normalizeIp(undefined)).toBeNull();
  });

  it('hashes with the dedicated key and separates purposes', () => {
    const h = hashVerifierIp('::ffff:203.0.113.7');
    expect(h).toBe(expectedIpHash('203.0.113.7'));
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(h).not.toBe(createHmac('sha256', 'other-key').update('203.0.113.7').digest('hex'));
    expect(rateLimitKey('203.0.113.7')).not.toBe(h);
    expect(rateLimitKey('203.0.113.7')).not.toContain('203.0.113.7');
  });

  it('strips client addresses from public request logs only', () => {
    const logged = {
      id: 1,
      method: 'GET',
      url: '/api/public/verify/certificates/CC-ZZZZ-ZZZZ-ZZZZ-ZZZZ',
      remoteAddress: '203.0.113.7',
      remotePort: 51234,
      headers: {
        'x-forwarded-for': '203.0.113.7',
        'x-real-ip': '203.0.113.7',
        forwarded: 'for=203.0.113.7',
        'user-agent': 'x',
      },
    };
    const safe = serializeRequestForLog(logged);
    expect(JSON.stringify(safe)).not.toContain('203.0.113.7');
    expect(safe).toMatchObject({ url: logged.url, method: 'GET', headers: { 'user-agent': 'x' } });

    const internal = { ...logged, url: '/api/certificates' };
    expect(serializeRequestForLog(internal)).toBe(internal);
  });

  it('refuses to start in production without a dedicated HMAC key', () => {
    const base = {
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
      APP_URL: 'https://verify.example.org',
    };
    expect(envSchema.safeParse(base).success).toBe(false);
    expect(envSchema.safeParse({ ...base, VERIFICATION_IP_HMAC_SECRET: 'too-short' }).success).toBe(
      false,
    );
    expect(
      envSchema.safeParse({ ...base, VERIFICATION_IP_HMAC_SECRET: 'k'.repeat(32) }).success,
    ).toBe(true);
  });
});
