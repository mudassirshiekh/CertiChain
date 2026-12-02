import { certIdHash, sha256Bytes } from '@certichain/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { processNextBlockchainJob, reclaimStaleJobs, sanitizeError } from '../src/worker/anchoring';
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

/**
 * These tests send real transactions to a local Hardhat chain running the real
 * CertiChainRegistry contract (started in globalSetup). Nothing is mocked.
 */
const app = makeApp();
const chain = chainClient();
let t: Awaited<ReturnType<typeof seedTenants>>;

beforeEach(async () => {
  await resetDb();
  t = await seedTenants();
});

async function drain(client = chain) {
  let n = 0;
  while (await processNextBlockchainJob(client)) n++;
  return n;
}

describe('anchoring single certificates', () => {
  it('issues on-chain, then marks the certificate ISSUED with verifiable proof', async () => {
    const a = await loginAs(app, t.adminA.email);
    const c = await issueCertificate(a);
    expect(await drain()).toBe(1);

    const detail = (await a.get(`/api/certificates/${c.id}`)).body;
    expect(detail.status).toBe('ISSUED');
    expect(detail.blockchain).toMatchObject({
      chainId: 31337,
      contractAddress: chain.config.registryAddress.toLowerCase(),
    });
    expect(detail.blockchain.txHash).toMatch(/^0x[0-9a-f]{64}$/);
    expect(Number(detail.blockchain.blockNumber)).toBeGreaterThan(0);
    expect(detail.anchoring).toMatchObject({ status: 'CONFIRMED', attempts: 1, lastError: null });

    const onchain = await chain.getCertificate(certIdHash(c.code));
    expect(onchain.dataHash).toBe(detail.blockchain.dataHash);
    expect(onchain.fileHash).toBe(detail.blockchain.fileHash);
    expect(onchain.issuerId).toBe(t.instA.onchainIssuerId);
    expect(onchain.revokedAt).toBe(0n);

    const pdf = await a.get(`/api/certificates/${c.id}/pdf`).buffer(true);
    expect(sha256Bytes(Buffer.from(pdf.body))).toBe(onchain.fileHash);

    const receipt = await chain.provider.getTransactionReceipt(detail.blockchain.txHash);
    expect(receipt?.status).toBe(1);
    expect(await prisma.auditLog.count({ where: { action: 'CERTIFICATE_ANCHORED' } })).toBe(1);
  });

  it('returns false when there is nothing to do', async () => {
    expect(await processNextBlockchainJob(chain)).toBe(false);
  });

  it('revocation after anchoring is written on-chain', async () => {
    const a = await loginAs(app, t.adminA.email);
    const c = await issueCertificate(a);
    await drain();
    await a.post(`/api/certificates/${c.id}/revoke`).send({ reason: 'Academic misconduct' });
    expect(await drain()).toBe(1);

    const detail = (await a.get(`/api/certificates/${c.id}`)).body;
    expect(detail.revocation.txHash).toMatch(/^0x[0-9a-f]{64}$/);
    expect(detail.revocation.confirmedAt).not.toBeNull();
    // The revocation has its own block (not the issuance block); an older row without one is filled
    // from the mined transaction when it is read
    const receipt = await chain.provider.getTransactionReceipt(detail.revocation.txHash);
    expect(detail.revocation.blockNumber).toBe(String(receipt!.blockNumber));
    expect(Number(detail.revocation.blockNumber)).toBeGreaterThan(
      Number(detail.blockchain.blockNumber),
    );
    await prisma.certificate.update({ where: { id: c.id }, data: { revokeBlockNumber: null } });
    const healed = (await a.get(`/api/certificates/${c.id}`)).body;
    expect(healed.revocation.blockNumber).toBe(String(receipt!.blockNumber));
    const onchain = await chain.getCertificate(certIdHash(c.code));
    expect(onchain.revokedAt).toBeGreaterThan(0n);
    expect(
      await prisma.auditLog.count({ where: { action: 'CERTIFICATE_REVOCATION_ANCHORED' } }),
    ).toBe(1);
  });

  it('a certificate revoked before anchoring is never written on-chain', async () => {
    const a = await loginAs(app, t.adminA.email);
    const c = await issueCertificate(a);
    await a.post(`/api/certificates/${c.id}/revoke`).send({ reason: 'Issued by mistake' });
    expect(await drain()).toBe(2); // ISSUE (skipped) + REVOKE (no-op)
    expect((await chain.getCertificate(certIdHash(c.code))).issuedAt).toBe(0n);
    const row = await prisma.certificate.findUniqueOrThrow({ where: { id: c.id } });
    expect(row).toMatchObject({ status: 'REVOKED', txHash: null });
  });

  it('reissue anchors the replacement and revokes the original on-chain', async () => {
    const a = await loginAs(app, t.adminA.email);
    const original = await issueCertificate(a);
    await drain();
    const next = (
      await a
        .post(`/api/certificates/${original.id}/reissue`)
        .send({ reason: 'Name corrected', recipientName: 'Grace M. Hopper' })
    ).body;
    await drain();
    expect((await chain.getCertificate(certIdHash(original.code))).revokedAt).toBeGreaterThan(0n);
    const jobs = await prisma.blockchainJob.findMany({
      select: { type: true, status: true, lastError: true, attempts: true },
    });
    expect(jobs.filter((j) => j.lastError)).toEqual([]);
    expect((await chain.getCertificate(certIdHash(next.code))).issuedAt).toBeGreaterThan(0n);
    expect((await a.get(`/api/certificates/${next.id}`)).body.status).toBe('ISSUED');
  });
});

describe('anchoring bulk batches', () => {
  it('anchors a whole batch with one transaction per chunk and completes the batch', async () => {
    const a = await loginAs(app, t.adminA.email);
    const rows = Array.from(
      { length: 5 },
      (_, i) => `Person ${i},p${i}@example.com,Cloud Computing,${isoDate(-1)}`,
    );
    const v = await a
      .post('/api/batches/validate')
      .attach(
        'file',
        Buffer.from(['recipient_name,recipient_email,title,issue_date', ...rows].join('\n')),
        'b.csv',
      );
    const id = v.body.batch.id;
    await a.post(`/api/batches/${id}/confirm`).send({});
    while ((await generatePendingDocuments(3)) > 0);
    expect(await drain()).toBe(2);

    const certs = await prisma.certificate.findMany({ where: { batchId: id } });
    expect(certs.every((c) => c.status === 'ISSUED')).toBe(true);
    expect(new Set(certs.map((c) => c.txHash)).size).toBe(2);
    for (const c of certs)
      expect((await chain.getCertificate(certIdHash(c.code))).fileHash).toBe(c.fileHash);

    const batch = (await a.get(`/api/batches/${id}`)).body;
    expect(batch).toMatchObject({
      status: 'COMPLETED',
      successCount: 5,
      failedCount: 0,
      certificates: { ISSUED: 5 },
    });
  });
});

describe('failure handling and recovery', () => {
  it('reconciles a certificate that is already on-chain (e.g. crash after sending) without re-sending', async () => {
    const a = await loginAs(app, t.adminA.email);
    const c = await issueCertificate(a);
    const row = await prisma.certificate.findUniqueOrThrow({ where: { id: c.id } });
    const tx = await chain.issue({
      certIdHash: certIdHash(c.code),
      dataHash: row.dataHash!,
      fileHash: row.fileHash!,
      issuerId: t.instA.onchainIssuerId,
    });
    await chain.provider.waitForTransaction(tx.hash);
    const nonceBefore = await chain.provider.getTransactionCount(chain.issuerAddress);

    expect(await drain()).toBe(1);
    expect(await chain.provider.getTransactionCount(chain.issuerAddress)).toBe(nonceBefore); // nothing sent
    const updated = await prisma.certificate.findUniqueOrThrow({ where: { id: c.id } });
    expect(updated).toMatchObject({ status: 'ISSUED', txHash: tx.hash });
  });

  it('never overwrites a conflicting on-chain record; the certificate is flagged FAILED', async () => {
    const a = await loginAs(app, t.adminA.email);
    const c = await issueCertificate(a);
    const fake = (s: string) => sha256Bytes(new TextEncoder().encode(s));
    await chain.provider.waitForTransaction(
      (
        await chain.issue({
          certIdHash: certIdHash(c.code),
          dataHash: fake('x'),
          fileHash: fake('y'),
          issuerId: fake('z'),
        })
      ).hash,
    );
    await drain();
    expect((await prisma.certificate.findUniqueOrThrow({ where: { id: c.id } })).status).toBe(
      'FAILED',
    );
    const log = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'CERTIFICATE_ANCHOR_FAILED' },
    });
    expect(log.metadata).toMatchObject({ reason: 'ON_CHAIN_MISMATCH' });
  });

  it('retries with backoff when the RPC is down, then marks FAILED; admins can retry later', async () => {
    const a = await loginAs(app, t.adminA.email);
    const c = await issueCertificate(a);
    const offline = chainClient({ rpcUrl: 'http://127.0.0.1:9/secret-api-key' });
    await prisma.blockchainJob.updateMany({ data: { maxAttempts: 2 } });

    expect(await processNextBlockchainJob(offline)).toBe(true);
    let job = await prisma.blockchainJob.findFirstOrThrow();
    expect(job).toMatchObject({ status: 'QUEUED', attempts: 1 });
    expect(job.runAfter.getTime()).toBeGreaterThan(Date.now());
    expect(job.lastError).toBeTruthy();
    expect(job.lastError).not.toContain('secret-api-key'); // RPC URLs never leak into errors
    expect(await processNextBlockchainJob(offline)).toBe(false); // backoff respected

    await prisma.blockchainJob.update({ where: { id: job.id }, data: { runAfter: new Date() } });
    await processNextBlockchainJob(offline);
    job = await prisma.blockchainJob.findFirstOrThrow();
    expect(job).toMatchObject({ status: 'FAILED', attempts: 2 });
    expect((await a.get(`/api/certificates/${c.id}`)).body.status).toBe('FAILED');
    expect(await prisma.auditLog.count({ where: { action: 'CERTIFICATE_ANCHOR_FAILED' } })).toBe(1);

    const retried = await a.post(`/api/certificates/${c.id}/retry-anchor`);
    expect(retried.body.status).toBe('PENDING');
    await drain();
    expect((await a.get(`/api/certificates/${c.id}`)).body.status).toBe('ISSUED');
  });

  it('failed on-chain revocations can be retried', async () => {
    const a = await loginAs(app, t.adminA.email);
    const c = await issueCertificate(a);
    await drain();
    await a.post(`/api/certificates/${c.id}/revoke`).send({ reason: 'Withdrawn by registrar' });
    await prisma.blockchainJob.updateMany({ where: { type: 'REVOKE' }, data: { maxAttempts: 1 } });
    await processNextBlockchainJob(chainClient({ rpcUrl: 'http://127.0.0.1:9' }));
    expect(
      (await prisma.blockchainJob.findFirstOrThrow({ where: { type: 'REVOKE' } })).status,
    ).toBe('FAILED');

    const retried = await a.post(`/api/certificates/${c.id}/retry-anchor`);
    expect(retried.status).toBe(200);
    await drain();
    expect((await a.get(`/api/certificates/${c.id}`)).body.revocation.confirmedAt).not.toBeNull();
    expect((await chain.getCertificate(certIdHash(c.code))).revokedAt).toBeGreaterThan(0n);
  });

  it('reclaims jobs abandoned mid-flight', async () => {
    const a = await loginAs(app, t.adminA.email);
    await issueCertificate(a);
    await prisma.blockchainJob.updateMany({
      data: { status: 'SUBMITTED', lockedAt: new Date(Date.now() - 3_600_000) },
    });
    expect(await reclaimStaleJobs(60_000)).toBe(1);
    expect(await drain()).toBe(1);
  });

  it('sanitizes error messages', () => {
    expect(
      sanitizeError(new Error('request to https://eth-sepolia.g.alchemy.com/v2/KEY failed')),
    ).toBe('request to [rpc] failed');
  });
});
