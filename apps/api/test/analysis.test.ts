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
} from './helpers';

/** Certificate Security Analysis and suspicious reports, against the real local chain and registry. */
const app = makeApp();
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
const analyse = (q: Record<string, string>) =>
  request(app).get('/api/public/verify/analysis').query(q);
const statusOf = (body: { checks: { id: string; status: string }[] }, id: string) =>
  body.checks.find((c) => c.id === id)?.status;

async function anchored(title?: string) {
  const a = await loginAs(app, t.adminA.email);
  const c = await issueCertificate(a, title ? { title } : {});
  await drain();
  const row = await prisma.certificate.findUniqueOrThrow({ where: { id: c.id } });
  return { a, c, row };
}

describe('certificate security analysis', () => {
  it('never claims PDF integrity from an ID alone, and confirms an original from ID + PDF fingerprint', async () => {
    const { row } = await anchored();
    const idOnly = (await analyse({ code: row.code })).body;
    expect(idOnly.verdict).toBe('REGISTERED_ID_ONLY');
    expect(statusOf(idOnly, 'pdf')).toBe('NOT_CHECKED');
    expect(idOnly.inputs).toEqual({ certificateId: true, pdfFingerprint: false });
    for (const id of ['registration', 'receipt', 'events', 'registry', 'revocation']) {
      expect(statusOf(idOnly, id)).toBe('PASSED');
    }

    const both = (await analyse({ code: row.code, fileHash: row.fileHash! })).body;
    expect(both.verdict).toBe('ORIGINAL');
    expect(statusOf(both, 'pdf')).toBe('PASSED');
    // A fingerprint alone finds the certificate too
    expect((await analyse({ fileHash: row.fileHash! })).body.verdict).toBe('ORIGINAL');
  });

  it('flags a modified PDF and a PDF of another certificate, and treats unknown records as unknown, not fraud', async () => {
    const { a, row } = await anchored();
    const modified = (await analyse({ code: row.code, fileHash: `0x${'ee'.repeat(32)}` })).body;
    expect(modified.verdict).toBe('MODIFIED');
    expect(statusOf(modified, 'pdf')).toBe('FAILED');

    const second = await issueCertificate(a, { title: 'Second course' });
    await drain();
    const other = await prisma.certificate.findUniqueOrThrow({ where: { id: second.id } });
    const swapped = (await analyse({ code: row.code, fileHash: other.fileHash! })).body;
    expect(swapped.verdict).toBe('MODIFIED');
    expect(JSON.stringify(swapped)).toContain(other.code);

    const unknown = (await analyse({ code: 'CC-AAAA-AAAA-AAAA-AAAA' })).body;
    expect(unknown.verdict).toBe('UNKNOWN');
    expect(unknown.summary).toMatch(/not proof of fraud/);
    expect(JSON.stringify(unknown)).not.toMatch(/forged/i);
    const unknownPdf = (await analyse({ fileHash: `0x${'dd'.repeat(32)}` })).body;
    expect(unknownPdf.verdict).toBe('UNKNOWN');
    expect(statusOf(unknownPdf, 'pdf')).toBe('WARNING');
  });

  it('still reports a registry-revoked certificate as revoked when the issuance receipt cannot be read (W19)', async () => {
    const { a, c, row } = await anchored();
    await a.post(`/api/certificates/${c.id}/revoke`).send({ reason: 'Issued in error' });
    await drain();
    // Simulate a public RPC that no longer returns the issuing transaction's receipt
    await prisma.certificate.update({
      where: { id: c.id },
      data: { txHash: `0x${'ab'.repeat(32)}` },
    });
    const r = (await analyse({ code: row.code })).body;
    expect(statusOf(r, 'registration')).not.toBe('PASSED');
    expect(r.verdict).toBe('REVOKED');
    expect(statusOf(r, 'revocation')).toBe('FAILED');
    // The same unreadable receipt on a certificate that is NOT revoked never becomes a pass
    const { row: live } = await anchored('Still active');
    await prisma.certificate.update({
      where: { id: live.id },
      data: { txHash: `0x${'cd'.repeat(32)}` },
    });
    const ok = (await analyse({ code: live.code })).body;
    expect(['PENDING', 'INCONCLUSIVE', 'INCONSISTENT']).toContain(ok.verdict);
    expect(ok.verdict).not.toBe('ORIGINAL');
    expect(ok.verdict).not.toBe('REGISTERED_ID_ONLY');
  });

  it('reports revocation from the registry, expiry as the platform record only, and demo status', async () => {
    const { a, c, row } = await anchored();
    await a.post(`/api/certificates/${c.id}/revoke`).send({ reason: 'Issued in error' });
    // Requested but not on the chain: a warning, not a revoked verdict, and never a pass
    let r = (await analyse({ code: row.code })).body;
    expect(statusOf(r, 'revocation')).toBe('WARNING');
    expect(r.verdict).toBe('INCONCLUSIVE');
    await drain();
    r = (await analyse({ code: row.code, fileHash: row.fileHash! })).body;
    expect(r.verdict).toBe('REVOKED');
    expect(statusOf(r, 'revocation')).toBe('FAILED');

    const { row: second } = await anchored('Expiring course');
    await prisma.certificate.update({
      where: { id: second.id },
      data: {
        issueDate: new Date('2019-01-01T00:00:00Z'),
        expiryDate: new Date('2020-01-01T00:00:00Z'),
      },
    });
    const expired = (await analyse({ code: second.code, fileHash: second.fileHash! })).body;
    expect(expired.verdict).toBe('EXPIRED');
    expect(statusOf(expired, 'expiry')).toBe('WARNING');

    await prisma.institution.update({ where: { id: t.instA.id }, data: { isDemo: true } });
    const demo = (await analyse({ code: second.code })).body;
    expect(demo.demo).toBe(true);
    expect(statusOf(demo, 'issuer')).toBe('WARNING');
  });

  it('never infers past authorisation from current permissions, and is honest when the chain cannot be read', async () => {
    const { row } = await anchored();
    const r = (await analyse({ code: row.code })).body;
    // Sent by the relayer: historical role grants are not examined
    expect(statusOf(r, 'authorization')).toBe('NOT_CHECKED');

    // A registry this server cannot read: inconclusive, never a false pass or fail
    await prisma.certificate.update({
      where: { id: row.id },
      data: { contractAddress: `0x${'12'.repeat(20)}` },
    });
    const down = (await analyse({ code: row.code, fileHash: row.fileHash! })).body;
    expect(down.verdict).toBe('INCONCLUSIVE');
    expect(statusOf(down, 'registration')).toBe('UNAVAILABLE');
    expect(statusOf(down, 'pdf')).not.toBe('PASSED');
  });

  it('exposes no personal data and rejects empty or malformed input', async () => {
    const { row } = await anchored();
    const text = JSON.stringify((await analyse({ code: row.code, fileHash: row.fileHash! })).body);
    expect(text).not.toContain(row.recipientName);
    expect(text).not.toContain(t.adminA.email);
    expect((await analyse({})).status).toBe(400);
    expect((await analyse({ code: 'nonsense' })).status).toBe(400);
  });
});

describe('suspicious certificate reports', () => {
  it('stores only keyed hashes, counts duplicates, and shows counts to the owning institution only', async () => {
    const { a, c, row } = await anchored();
    const post = (body: object) => request(app).post('/api/public/verify/report').send(body);
    const first = await post({ code: row.code, reason: 'MODIFIED_PDF', note: 'Looks edited' });
    expect(first.status, first.text).toBe(201);
    expect(first.body).toEqual({ received: true, duplicate: false });
    expect((await post({ code: row.code, reason: 'MODIFIED_PDF' })).body.duplicate).toBe(true);

    const stored = await prisma.suspiciousReport.findMany();
    expect(stored).toHaveLength(1);
    expect(stored[0]!.subjectHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(stored)).not.toContain(row.code);
    expect(JSON.stringify(stored)).not.toContain('127.0.0.1');
    expect(stored[0]).toMatchObject({ certificateId: c.id, institutionId: t.instA.id });

    // The PDF fingerprint is never stored in clear
    await post({ fileHash: `0x${'ee'.repeat(32)}`, reason: 'OTHER' });
    expect(JSON.stringify(await prisma.suspiciousReport.findMany())).not.toContain('ee'.repeat(32));

    const mine = (await a.get(`/api/certificates/${c.id}/reports`)).body;
    expect(mine).toMatchObject({ total: 1, distinctReporters: 1 });
    expect(mine.latest[0].reason).toBe('MODIFIED_PDF');
    expect((await analyse({ code: row.code })).body.reports).toBe(1);
    const b = await loginAs(app, t.adminB.email);
    expect((await b.get(`/api/certificates/${c.id}/reports`)).status).toBe(404);
  });

  it('is rate limited and validates input', async () => {
    const { row } = await anchored();
    const limited = makeApp({ rateLimit: { reportsPerHour: 2 } });
    const send = (reason: string) =>
      request(limited).post('/api/public/verify/report').send({ code: row.code, reason });
    expect((await send('OTHER')).status).toBe(201);
    expect((await send('WRONG_DETAILS')).status).toBe(201);
    expect((await send('MODIFIED_PDF')).status).toBe(429);
    const bad = (body: object) => request(app).post('/api/public/verify/report').send(body);
    expect((await bad({ reason: 'OTHER' })).status).toBe(400);
    expect((await bad({ code: row.code, reason: 'BOGUS' })).status).toBe(400);
  });
});
