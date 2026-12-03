import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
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
  reclassifyForTest,
} from './helpers';

/** Employer verification portal API: statuses, demo handling, privacy, limits, honesty about failures. */
const app = makeApp({ rateLimit: { employerPer10Min: 1000 } });
const chain = chainClient();
let t: Awaited<ReturnType<typeof seedTenants>>;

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
const verify = (items: unknown) => request(app).post('/api/public/employer/verify').send({ items });

async function anchored(title = 'Applied Cryptography') {
  const a = await loginAs(app, t.adminA.email);
  const c = await issueCertificate(a, { title });
  await drain();
  const row = await prisma.certificate.findUniqueOrThrow({ where: { id: c.id } });
  return { a, c, row };
}

describe('input validation and limits', () => {
  it('rejects empty, oversized, malformed and subject-less requests', async () => {
    expect((await verify([])).status).toBe(400);
    expect((await verify('nope')).status).toBe(400);
    expect((await verify([{}])).status).toBe(400);
    expect((await verify([{ code: 'not-an-id' }])).status).toBe(400);
    expect((await verify([{ fileHash: '0x12' }])).status).toBe(400);
    const tooMany = Array.from({ length: 51 }, () => ({ code: 'CC-AAAA-BBBB-CCCC-DDDD' }));
    expect((await verify(tooMany)).status).toBe(400);
    expect((await verify([{ code: 'CC-AAAA-BBBB-CCCC-DDDD', label: 'x'.repeat(81) }])).status).toBe(
      400,
    );
  });

  it('is rate limited per connection', async () => {
    const limited = makeApp({ rateLimit: { employerPer10Min: 2 } });
    const one = [{ code: 'CC-AAAA-BBBB-CCCC-DDDD' }];
    const send = () => request(limited).post('/api/public/employer/verify').send({ items: one });
    expect((await send()).status).toBe(200);
    expect((await send()).status).toBe(200);
    expect((await send()).status).toBe(429);
  });
});

describe('results', () => {
  it('classifies valid, revoked, expired, modified, unknown and PDF-matched credentials', async () => {
    const valid = await anchored('Valid One');
    const revoked = await anchored('Revoked One');
    const expired = await anchored('Expired One');
    expect(
      (await revoked.a.post(`/api/certificates/${revoked.c.id}/revoke`).send({ reason: 'Error' }))
        .status,
    ).toBeLessThan(300);
    await drain();
    await prisma.certificate.update({
      where: { id: expired.c.id },
      data: { issueDate: new Date('2019-01-01'), expiryDate: new Date('2020-01-01') },
    });

    const res = await verify([
      { code: valid.row.code, label: 'a.pdf' },
      { code: revoked.row.code },
      { code: expired.row.code },
      { code: valid.row.code, fileHash: valid.row.fileHash },
      { code: valid.row.code, fileHash: `0x${'ab'.repeat(32)}` },
      { fileHash: `0x${'cd'.repeat(32)}` },
      { code: 'CC-AAAA-BBBB-CCCC-DDDD' },
    ]);
    expect(res.status).toBe(200);
    const r = res.body.results as {
      status: string;
      pdfMatched: boolean;
      label: string | null;
      institution: { standing: string; profileSlug: string | null } | null;
      chain: { issueTxHash: string | null } | null;
    }[];
    expect(r.map((x) => x.status)).toEqual([
      'VALID',
      'REVOKED',
      'EXPIRED',
      'VALID',
      'MODIFIED',
      'UNKNOWN',
      'UNKNOWN',
    ]);
    expect(r[0]!.label).toBe('a.pdf');
    expect(r[0]!.pdfMatched).toBe(false); // ID only: no claim about any PDF
    expect(r[3]!.pdfMatched).toBe(true);
    expect(r[0]!.institution).toMatchObject({ standing: 'VERIFIED', profileSlug: null });
    expect(r[0]!.chain?.issueTxHash).toMatch(/^0x[0-9a-f]{64}$/);
    expect(res.body.summary).toMatchObject({
      VALID: 2,
      REVOKED: 1,
      EXPIRED: 1,
      MODIFIED: 1,
      UNKNOWN: 2,
    });
    expect(res.body.limitations.length).toBeGreaterThan(2);
  });

  it('is inconclusive, never valid, when the issuer or the revocation state is in doubt', async () => {
    const { a, c, row } = await anchored();
    const status = async () => (await verify([{ code: row.code }])).body.results[0].status;
    expect(await status()).toBe('VALID');
    await prisma.institution.update({ where: { id: t.instA.id }, data: { status: 'SUSPENDED' } });
    expect(await status()).toBe('INCONCLUSIVE');
    await prisma.institution.update({ where: { id: t.instA.id }, data: { status: 'APPROVED' } });
    // Revocation requested but not yet on the blockchain: not a pass
    await a.post(`/api/certificates/${c.id}/revoke`).send({ reason: 'Issued in error' });
    expect(await status()).toBe('INCONCLUSIVE');
  });

  it('never calls a sandbox (Demo) credential valid, and links only published profiles', async () => {
    const { row } = await anchored();
    await reclassifyForTest(t.instA.id, { isDemo: true });
    await prisma.institution.update({
      where: { id: t.instA.id },
      data: { publicProfileEnabled: true },
    });
    const { results } = (await verify([{ code: row.code }])).body;
    expect(results[0].status).toBe('DEMO');
    expect(results[0].analysis.demo).toBe(true);
    expect(results[0].institution).toMatchObject({
      standing: 'DEMO',
      profileSlug: t.instA.slug,
    });
  });

  it('is honest when the registry cannot be read: inconclusive, never a pass', async () => {
    const { row } = await anchored();
    await prisma.certificate.update({
      where: { id: row.id },
      data: { contractAddress: `0x${'12'.repeat(20)}` },
    });
    const { results, summary } = (await verify([{ code: row.code }])).body;
    expect(results[0].status).toBe('INCONCLUSIVE');
    expect(summary.VALID).toBe(0);
  });

  it('checks duplicates once but returns every row in order', async () => {
    const { row } = await anchored();
    const { results } = (
      await verify([
        { code: row.code, label: 'first' },
        { code: row.code, label: 'second' },
      ])
    ).body;
    expect(results.map((x: { label: string; index: number }) => [x.index, x.label])).toEqual([
      [0, 'first'],
      [1, 'second'],
    ]);
  });
});

describe('privacy', () => {
  it('never returns recipient details, staff, contact emails or other institutions', async () => {
    const { row } = await anchored();
    const text = JSON.stringify((await verify([{ code: row.code }])).body);
    for (const secret of [
      'Grace Hopper',
      'grace@example.com',
      t.adminA.email,
      t.issuerA.email,
      t.instA.contactEmail,
      t.instB.name,
    ]) {
      expect(text).not.toContain(secret);
    }
  });

  it('is never cached and the input stays out of any stored record', async () => {
    const { row } = await anchored();
    const res = await verify([{ code: row.code }]);
    expect(res.headers['cache-control']).toBe('no-store');
    const audits = await prisma.auditLog.count({ where: { action: { contains: 'VERIF' } } });
    expect(audits).toBe(0);
  });
});
