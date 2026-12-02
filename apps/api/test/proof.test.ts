import { generateCertificateCode } from '../src/lib/ids';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { processNextBlockchainJob } from '../src/worker/anchoring';
import { generatePendingDocuments } from '../src/worker/documents';
import {
  chainClient,
  isoDate,
  issueCertificate,
  loginAs,
  makeApp,
  prisma,
  resetDb,
  seedTenants,
} from './helpers';

/** Blockchain Proof Explorer against the real local chain and registry contract. */
const app = makeApp();
const chain = chainClient();
let t: Awaited<ReturnType<typeof seedTenants>>;

beforeEach(async () => {
  await resetDb();
  t = await seedTenants();
});

const drain = async () => {
  while (await processNextBlockchainJob(chain)) {
    /* run every queued job */
  }
};

describe('blockchain proof explorer', () => {
  it('reads and verifies the issuance, then the revocation, from the chain', async () => {
    const a = await loginAs(app, t.adminA.email);
    const c = await issueCertificate(a);
    await drain();
    const proof = (await a.get(`/api/certificates/${c.id}/proof`)).body;
    expect(proof.registry).toMatchObject({
      chainId: 31337,
      type: 'PRODUCTION',
      address: chain.config.registryAddress.toLowerCase(),
    });
    expect(proof.issuance).toMatchObject({
      status: 'CONFIRMED',
      verified: true,
      signingMethod: 'CUSTODIAL',
    });
    expect(proof.issuance.events.map((e: { name: string }) => e.name)).toEqual([
      'CertificateIssued',
    ]);
    expect(proof.issuance.events[0].args.dataHash).toBe(proof.fingerprints.dataHash);
    expect(BigInt(proof.issuance.gasUsed)).toBeGreaterThan(0n);
    expect(BigInt(proof.issuance.feeWei)).toBe(
      BigInt(proof.issuance.gasUsed) * BigInt(proof.issuance.gasPriceWei),
    );
    expect(proof.revocation).toBeNull();

    await a.post(`/api/certificates/${c.id}/revoke`).send({ reason: 'Issued in error' });
    // Requested but not yet on the chain: honest pending, never verified
    const pending = (await a.get(`/api/certificates/${c.id}/proof`)).body;
    expect(pending.revocation).toMatchObject({ status: 'PENDING', verified: false, txHash: null });
    await drain();
    const done = (await a.get(`/api/certificates/${c.id}/proof`)).body;
    expect(done.revocation).toMatchObject({ status: 'CONFIRMED', verified: true });
    expect(done.revocation.events[0].name).toBe('CertificateRevoked');
    expect(Number(done.revocation.blockNumber)).toBeGreaterThan(Number(done.issuance.blockNumber));
  });

  it('is tenant scoped, and the public view exposes only chain data (no personal data)', async () => {
    const a = await loginAs(app, t.adminA.email);
    const c = await issueCertificate(a);
    await drain();
    const b = await loginAs(app, t.adminB.email);
    expect((await b.get(`/api/certificates/${c.id}/proof`)).status).toBe(404);

    const pub = await request(app).get(`/api/public/verify/certificates/${c.code}/proof`);
    expect(pub.status).toBe(200);
    expect(pub.body.issuance.verified).toBe(true);
    const text = JSON.stringify(pub.body);
    for (const secret of [c.recipientName, t.adminA.email]) {
      if (secret) expect(text).not.toContain(secret);
    }
    // Unknown IDs look the same as before
    const none = await request(app).get(
      '/api/public/verify/certificates/CC-AAAA-AAAA-AAAA-AAAA/proof',
    );
    expect(none.status).toBe(404);
  });

  it('never presents missing or inconsistent evidence as verified', async () => {
    const a = await loginAs(app, t.adminA.email);
    const c = await issueCertificate(a);
    await drain();
    const stored = await prisma.certificate.findUniqueOrThrow({ where: { id: c.id } });

    // A transaction the chain does not have: pending, not verified
    await prisma.certificate.update({
      where: { id: c.id },
      data: { txHash: `0x${'ab'.repeat(32)}` },
    });
    let p = (await a.get(`/api/certificates/${c.id}/proof`)).body.issuance;
    expect(p).toMatchObject({ status: 'PENDING', verified: false });

    // A real transaction whose event does not match the stored fingerprint
    await prisma.certificate.update({
      where: { id: c.id },
      data: { txHash: stored.txHash, dataHash: `0x${'cd'.repeat(32)}` },
    });
    p = (await a.get(`/api/certificates/${c.id}/proof`)).body.issuance;
    expect(p).toMatchObject({ status: 'MISMATCH', verified: false });

    // A registry this server does not know: could not be checked
    await prisma.certificate.update({
      where: { id: c.id },
      data: { dataHash: stored.dataHash, contractAddress: `0x${'12'.repeat(20)}` },
    });
    const unknown = (await a.get(`/api/certificates/${c.id}/proof`)).body;
    expect(unknown.registry.type).toBe('UNKNOWN');
    expect(unknown.issuance).toMatchObject({ status: 'UNAVAILABLE', verified: false });
  });
});

const HEADER =
  'recipient_name,recipient_email,title,issue_date,description,grade,expiry_date,external_ref';

describe('bulk issuance proofs and lifecycle timeline', () => {
  it('shows one shared transaction for every certificate of a bulk batch, each verified on its own event', async () => {
    const a = await loginAs(app, t.adminA.email);
    const rows = ['Ada One', 'Bob Two', 'Cy Three'].map(
      (n, i) => `${n},bulk${i}@example.com,Bulk Course,${isoDate(-1)},,,,`,
    );
    const up = await a
      .post('/api/batches/validate')
      .attach('file', Buffer.from([HEADER, ...rows].join('\n')), 'b.csv');
    expect(up.status).toBe(201);
    const confirm = await a.post(`/api/batches/${up.body.batch.id}/confirm`).send({});
    expect(confirm.status, confirm.text).toBeLessThan(300);
    await generatePendingDocuments();
    await drain();
    const certs = await prisma.certificate.findMany({ where: { batchId: up.body.batch.id } });
    expect(certs).toHaveLength(3);
    const proofs = await Promise.all(
      certs.map(async (c) => (await a.get(`/api/certificates/${c.id}/proof`)).body),
    );
    for (const p of proofs) {
      expect(p.issuance).toMatchObject({ status: 'CONFIRMED', verified: true, batchSize: 3 });
      // Only this certificate's own event is shown, never its siblings' hashes
      expect(p.issuance.events).toHaveLength(1);
    }
    expect(new Set(proofs.map((p) => p.issuance.txHash)).size).toBe(1);
    expect(new Set(proofs.map((p) => p.issuance.feeWei)).size).toBe(1);
    expect(new Set(proofs.map((p) => p.fingerprints.certIdHash)).size).toBe(3);

    const tl = (await a.get(`/api/certificates/${certs[0]!.id}/timeline`)).body;
    expect(tl.events.map((e: { kind: string }) => e.kind)).toEqual(
      expect.arrayContaining(['BATCH_VALIDATED', 'CREATED', 'FINGERPRINTED', 'ISSUED_ON_CHAIN']),
    );
  });

  it('builds a chronological timeline that separates verified on-chain events from off-chain records', async () => {
    const a = await loginAs(app, t.adminA.email);
    const c = await issueCertificate(a);
    await drain();
    await a.post(`/api/certificates/${c.id}/revoke`).send({ reason: 'Issued in error' });
    let tl = (await a.get(`/api/certificates/${c.id}/timeline`)).body;
    const kinds = tl.events.map((e: { kind: string }) => e.kind);
    expect(kinds).toEqual(
      expect.arrayContaining([
        'CREATED',
        'ISSUED_ON_CHAIN',
        'REVOCATION_REQUESTED',
        'REVOKED_ON_CHAIN',
      ]),
    );
    // Revocation requested but not on the chain: shown, with no time and never verified
    const waiting = tl.events.find((e: { id: string }) => e.id === 'revocation-pending');
    expect(waiting).toMatchObject({ source: 'ONCHAIN', verified: false, at: null });
    expect(tl.events.at(-1).id).toBe('revocation-pending');

    await drain();
    tl = (await a.get(`/api/certificates/${c.id}/timeline`)).body;
    const times = tl.events.map((e: { at: string }) => e.at);
    expect([...times].sort()).toEqual(times);
    const issued = tl.events.find((e: { kind: string }) => e.kind === 'ISSUED_ON_CHAIN');
    const revoked = tl.events.find((e: { kind: string }) => e.kind === 'REVOKED_ON_CHAIN');
    expect(issued).toMatchObject({ source: 'ONCHAIN', verified: true });
    expect(revoked).toMatchObject({ source: 'ONCHAIN', verified: true });
    expect(revoked.blockNumber).not.toBe(issued.blockNumber);
    expect(tl.events.find((e: { kind: string }) => e.kind === 'CREATED').actor).toMatchObject({
      name: expect.any(String),
    });
    expect(
      tl.events.filter((e: { source: string }) => e.source === 'OFFCHAIN').length,
    ).toBeGreaterThan(1);

    // Another institution cannot read it; the public one has no actors, reasons or audit data
    expect(
      (await (await loginAs(app, t.adminB.email)).get(`/api/certificates/${c.id}/timeline`)).status,
    ).toBe(404);
    const pub = await request(app).get(`/api/public/verify/certificates/${c.code}/timeline`);
    expect(pub.status).toBe(200);
    expect(pub.body.events.every((e: { actor: unknown }) => e.actor === null)).toBe(true);
    expect(JSON.stringify(pub.body)).not.toContain('Issued in error');
    expect(JSON.stringify(pub.body)).not.toContain(t.adminA.email);
    expect(
      (await request(app).get('/api/public/verify/certificates/CC-AAAA-AAAA-AAAA-AAAA/timeline'))
        .status,
    ).toBe(404);
  });

  it('does not invent history for a record with no audit trail, and does not call unchecked chain data verified', async () => {
    const a = await loginAs(app, t.adminA.email);
    const c = await issueCertificate(a);
    await drain();
    // A historical record: a copy with no audit trail whose transaction the chain does not have
    const {
      id: _id,
      code: _code,
      templateSnapshot: _snapshot,
      ...rest
    } = await prisma.certificate.findUniqueOrThrow({
      where: { id: c.id },
    });
    const old = await prisma.certificate.create({
      data: {
        ...rest,
        code: generateCertificateCode(),
        title: 'Historical record',
        fileHash: null,
        batchId: null,
        batchRowNumber: null,
        txHash: `0x${'ab'.repeat(32)}`,
      },
    });
    const tl = (await a.get(`/api/certificates/${old.id}/timeline`)).body;
    expect(tl.historyIncomplete).toBe(true);
    expect(tl.events.map((e: { kind: string }) => e.kind)).not.toContain('SIGNATURE_REQUESTED');
    expect(tl.events.find((e: { kind: string }) => e.kind === 'ISSUED_ON_CHAIN')).toMatchObject({
      verified: false,
    });
  });
});
