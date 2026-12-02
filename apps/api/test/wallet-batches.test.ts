import { certIdHash } from '@certichain/shared';
import { JsonRpcProvider, Wallet, type HDNodeWallet } from 'ethers';
import { randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getRegistryReader } from '../src/blockchain/registry-reader';
import { env } from '../src/config/env';
import { reconcileWalletJobs } from '../src/modules/anchoring/anchoring.service';
import { generateCertificateCode, generateSalt } from '../src/lib/ids';
import { processNextBlockchainJob } from '../src/worker/anchoring';
import { generatePendingDocuments } from '../src/worker/documents';
import { TEST_CHAIN } from './chain';
import type { agent } from './helpers';
import {
  chainClient,
  isoDate,
  loginAs,
  makeApp,
  MODERN_TEMPLATE_ID,
  prisma,
  resetDb,
  seedTenants,
} from './helpers';

/**
 * W6: wallet-signed bulk issuance. Real CSV upload, real PDFs and hashes, real transactions on the
 * local Hardhat node; the platform manager is Hardhat account #2. The browser is the only simulated
 * part elsewhere, so everything here is what the server itself enforces.
 */
const app = makeApp();
const provider = new JsonRpcProvider(TEST_CHAIN.rpcUrl, TEST_CHAIN.chainId, {
  staticNetwork: true,
  cacheTimeout: -1,
});
const manager = new Wallet(TEST_CHAIN.issuerManagerKey, provider);
const reader = getRegistryReader()!;
const limits = env as { WALLET_MAX_TX_GAS: number };

type Signer = Wallet | HDNodeWallet;
let t: Awaited<ReturnType<typeof seedTenants>>;
let platform: ReturnType<typeof agent>;
let adminA: ReturnType<typeof agent>;
let issuerA: ReturnType<typeof agent>;

async function funded(balance = '0x56BC75E2D63100000') {
  const w = Wallet.createRandom().connect(provider);
  await provider.send('hardhat_setBalance', [w.address, balance]);
  return w;
}
const link = (userId: string, w: Signer) =>
  prisma.userWallet.create({ data: { userId, address: w.address.toLowerCase() } });

async function sendTx(w: Signer, tx: { to: string; data: string }) {
  const sent = await w.sendTransaction({ to: tx.to, data: tx.data });
  await sent.wait();
  return sent.hash.toLowerCase();
}

async function authorize(userId: string, w: Signer) {
  const row = await link(userId, w);
  const req = await adminA.post('/api/institution/wallet-permissions').send({ walletId: row.id });
  expect(req.status, req.text).toBe(201);
  const prep = await platform.post(`/api/admin/wallet-permissions/${req.body.id}/prepare`);
  const done = await platform
    .post(`/api/admin/wallet-permissions/${req.body.id}/confirm`)
    .send({ txHash: await sendTx(manager, prep.body) });
  expect(done.status, done.text).toBe(200);
}

const prepare = (who: ReturnType<typeof agent>, jobId: string, w: Signer) =>
  who.post(`/api/anchoring/jobs/${jobId}/transaction`).send({ wallet: w.address });
const submit = (who: ReturnType<typeof agent>, jobId: string, txHash: string) =>
  who.post(`/api/anchoring/jobs/${jobId}/submitted`).send({ txHash });

/** Prepares, sends and reports one chunk; returns the confirmed job. */
async function signChunk(who: ReturnType<typeof agent>, jobId: string, w: Signer) {
  const prep = await prepare(who, jobId, w);
  expect(prep.status, prep.text).toBe(200);
  const res = await submit(who, jobId, await sendTx(w, prep.body));
  expect(res.status, res.text).toBe(200);
  return res.body;
}

beforeEach(async () => {
  await resetDb();
  t = await seedTenants();
  await link(t.platformAdmin.id, manager);
  platform = await loginAs(app, t.platformAdmin.email);
  adminA = await loginAs(app, t.adminA.email);
  issuerA = await loginAs(app, t.issuerA.email);
});
afterEach(() => {
  limits.WALLET_MAX_TX_GAS = 8_000_000;
});

async function setup() {
  const issuerWallet = await funded();
  const adminWallet = await funded();
  await authorize(t.issuerA.id, issuerWallet);
  await authorize(t.adminA.id, adminWallet);
  expect((await adminA.put('/api/institution/signing-mode').send({ mode: 'WALLET' })).status).toBe(
    200,
  );
  return { issuerWallet, adminWallet };
}

const HEADER =
  'recipient_name,recipient_email,title,issue_date,description,grade,expiry_date,external_ref';
const csv = (n: number) =>
  [
    HEADER,
    ...Array.from(
      { length: n },
      (_, i) => `Person ${i + 1},person${i + 1}@example.com,Course ${i + 1},${isoDate(-1)},,,,`,
    ),
  ].join('\n');

/** Uploads a CSV, confirms it, and lets the worker render documents and queue the chunks. */
async function confirmedBatch(rows: number, chunk: number, who = issuerA) {
  const up = await who
    .post('/api/batches/validate')
    .attach('file', Buffer.from(csv(rows)), 'b.csv');
  expect(up.status, up.text).toBe(201);
  const confirm = await who.post(`/api/batches/${up.body.batch.id}/confirm`).send({});
  expect(confirm.status, confirm.text).toBe(202);
  while ((await generatePendingDocuments(chunk)) > 0);
  const chunks = await prisma.blockchainJob.findMany({
    where: { institutionId: t.instA.id, type: 'ISSUE_BATCH' },
    orderBy: { createdAt: 'asc' },
  });
  return { batchId: up.body.batch.id as string, chunks };
}

const statuses = async (batchId: string) =>
  (await prisma.certificate.groupBy({ by: ['status'], where: { batchId }, _count: { _all: true } }))
    .map((g) => `${g.status}:${g._count._all}`)
    .sort();

describe('wallet-signed bulk issuance', () => {
  it('queues one signature request per chunk, never lets the relayer touch them, and tracks progress', async () => {
    await setup();
    const { batchId, chunks } = await confirmedBatch(7, 3);
    expect(chunks.map((c) => c.certificateIds.length)).toEqual([3, 3, 1]);
    for (const c of chunks) {
      expect(c).toMatchObject({
        status: 'AWAITING_SIGNATURE',
        signingMode: 'WALLET',
        institutionId: t.instA.id,
      });
    }
    // Server signing never picks these up
    expect(await processNextBlockchainJob(chainClient())).toBe(false);
    expect(await statuses(batchId)).toEqual(['PENDING:7']);

    const detail = await issuerA.get(`/api/batches/${batchId}`);
    expect(detail.body.signing).toMatchObject({
      total: 3,
      awaiting: 3,
      submitted: 0,
      confirmed: 0,
      preparing: 0,
    });
  });

  it('signs every chunk with the wallet, verifies each on-chain, and completes the batch', async () => {
    const { issuerWallet } = await setup();
    const { batchId, chunks } = await confirmedBatch(7, 3);

    for (const c of chunks) {
      const job = await signChunk(issuerA, c.id, issuerWallet);
      expect(job).toMatchObject({
        status: 'CONFIRMED',
        signerAddress: issuerWallet.address.toLowerCase(),
        certificateCount: c.certificateIds.length,
      });
    }
    expect(await statuses(batchId)).toEqual(['ISSUED:7']);
    const batch = (await issuerA.get(`/api/batches/${batchId}`)).body;
    expect(batch).toMatchObject({ status: 'COMPLETED', successCount: 7 });
    expect(batch.signing).toMatchObject({ total: 3, confirmed: 3, awaiting: 0 });

    // Every certificate is really on-chain, anchored by the institution's wallet
    const certs = await prisma.certificate.findMany({ where: { batchId } });
    for (const c of certs) {
      const rec = await reader.getCertificate(certIdHash(c.code));
      expect(rec.issuedAt).toBeGreaterThan(0n);
      expect(rec.dataHash).toBe(c.dataHash);
      expect(c.txHash).toMatch(/^0x[0-9a-f]{64}$/);
    }
    const audit = await prisma.auditLog.findMany({ where: { action: 'CERTIFICATE_ANCHORED' } });
    expect(audit).toHaveLength(3);
    expect(audit.every((a) => (a.metadata as { mode: string }).mode === 'WALLET')).toBe(true);
    expect(await processNextBlockchainJob(chainClient())).toBe(false);
  });

  it('resumes after a rejected or abandoned signature, and any permitted wallet of the institution can continue', async () => {
    const { issuerWallet, adminWallet } = await setup();
    const { batchId, chunks } = await confirmedBatch(7, 3);

    await signChunk(issuerA, chunks[0]!.id, issuerWallet);
    // The user rejected chunk 2 in MetaMask: nothing was reported; the chunk is still open
    expect(
      (await prisma.blockchainJob.findUniqueOrThrow({ where: { id: chunks[1]!.id } })).status,
    ).toBe('AWAITING_SIGNATURE');
    // A signed chunk cannot be signed again
    const again = await prepare(issuerA, chunks[0]!.id, issuerWallet);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('NOT_AWAITING_SIGNATURE');

    // A different authorised wallet finishes the batch
    await signChunk(adminA, chunks[1]!.id, adminWallet);
    await signChunk(issuerA, chunks[2]!.id, issuerWallet);
    expect(await statuses(batchId)).toEqual(['ISSUED:7']);
    const signers = (await prisma.blockchainJob.findMany({ where: { type: 'ISSUE_BATCH' } })).map(
      (j) => j.signerAddress,
    );
    expect(new Set(signers).size).toBe(2);
  });

  it('never confirms a chunk from a transaction that belongs to another chunk, and the right chunk still confirms', async () => {
    const { issuerWallet } = await setup();
    const { chunks } = await confirmedBatch(6, 3);
    const prep2 = await prepare(issuerA, chunks[1]!.id, issuerWallet);
    const hash2 = await sendTx(issuerWallet, prep2.body);

    // Chunk 2's transaction reported against chunk 1
    const wrong = await submit(issuerA, chunks[0]!.id, hash2);
    expect(wrong.status).toBe(200);
    expect(wrong.body.status).toBe('AWAITING_SIGNATURE');
    expect(wrong.body.lastError).toMatch(/does not match/);
    const first = await prisma.certificate.findMany({
      where: { id: { in: chunks[0]!.certificateIds } },
    });
    expect(first.every((c) => c.status === 'PENDING')).toBe(true);

    // ...and reported against its own chunk it is accepted
    const right = await submit(issuerA, chunks[1]!.id, hash2);
    expect(right.body.status).toBe('CONFIRMED');
  });

  it('refuses another institution, other roles for foreign wallets, and unauthorised wallets', async () => {
    const { issuerWallet } = await setup();
    const { chunks } = await confirmedBatch(4, 2);
    const issuerB = await loginAs(app, t.issuerB.email);
    expect((await prepare(issuerB, chunks[0]!.id, issuerWallet)).status).toBe(404);
    expect((await submit(issuerB, chunks[0]!.id, `0x${'a'.repeat(64)}`)).status).toBe(404);

    const stranger = await funded();
    await link(t.issuerA.id, stranger); // linked but never authorised by the platform
    const denied = await prepare(issuerA, chunks[0]!.id, stranger);
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe('WALLET_NOT_AUTHORIZED');

    // A wallet linked to someone else cannot be borrowed
    const borrowed = await prepare(adminA, chunks[0]!.id, issuerWallet);
    expect(borrowed.status).toBe(403);
    expect(borrowed.body.error.code).toBe('WALLET_NOT_LINKED');
  });

  it('measures gas, checks the wallet balance, and refuses a send that cannot succeed', async () => {
    const { issuerWallet } = await setup();
    const { chunks } = await confirmedBatch(3, 3);
    const ok = await prepare(issuerA, chunks[0]!.id, issuerWallet);
    expect(ok.status).toBe(200);
    expect(ok.body.count).toBe(3);
    expect(BigInt(ok.body.gas)).toBeGreaterThan(21_000n);
    expect(BigInt(ok.body.gasLimit)).toBeGreaterThan(BigInt(ok.body.gas));
    expect(BigInt(ok.body.maxFeeWei)).toBeGreaterThan(0n);

    // A wallet without funds is told so before MetaMask opens
    await provider.send('hardhat_setBalance', [issuerWallet.address, '0x1']);
    const poor = await prepare(issuerA, chunks[0]!.id, issuerWallet);
    expect(poor.status).toBe(409);
    expect(poor.body.error.code).toBe('INSUFFICIENT_FUNDS');
  });

  it('splits a chunk that would use too much gas, so every transaction stays sendable', async () => {
    const { issuerWallet } = await setup();
    const { batchId, chunks } = await confirmedBatch(6, 6);
    expect(chunks).toHaveLength(1);
    const whole = await prepare(issuerA, chunks[0]!.id, issuerWallet);
    const gas = Number(whole.body.gas);

    limits.WALLET_MAX_TX_GAS = Math.floor(gas * 0.7);
    const half = await prepare(issuerA, chunks[0]!.id, issuerWallet);
    expect(half.status, half.text).toBe(200);
    expect(half.body.count).toBeLessThan(6);
    const jobs = await prisma.blockchainJob.findMany({
      where: { type: 'ISSUE_BATCH' },
      orderBy: { createdAt: 'asc' },
    });
    expect(jobs.length).toBeGreaterThan(1);
    expect(jobs.flatMap((j) => j.certificateIds).sort()).toEqual(
      chunks[0]!.certificateIds.slice().sort(),
    ); // nothing lost or duplicated

    for (const j of jobs) await signChunk(issuerA, j.id, issuerWallet);
    expect(await statuses(batchId)).toEqual(['ISSUED:6']);
  });

  it('leaves out certificates revoked while waiting, and still completes the rest', async () => {
    const { issuerWallet, adminWallet } = await setup();
    const { batchId, chunks } = await confirmedBatch(3, 3);
    const victim = chunks[0]!.certificateIds[0]!;
    const rev = await adminA
      .post(`/api/certificates/${victim}/revoke`)
      .send({ reason: 'Issued in error' });
    expect(rev.status, rev.text).toBe(200);

    const job = await signChunk(issuerA, chunks[0]!.id, issuerWallet);
    expect(job).toMatchObject({ status: 'CONFIRMED', certificateCount: 2 });
    const certs = await prisma.certificate.findMany({ where: { batchId } });
    expect(certs.find((c) => c.id === victim)).toMatchObject({ status: 'REVOKED', txHash: null });
    expect(certs.filter((c) => c.status === 'ISSUED')).toHaveLength(2);
    expect(
      (await reader.getCertificate(certIdHash(certs.find((c) => c.id === victim)!.code))).issuedAt,
    ).toBe(0n);
    void adminWallet;
  });

  it('recovers a chunk whose transaction was sent but never reported', async () => {
    const { issuerWallet } = await setup();
    const { batchId, chunks } = await confirmedBatch(3, 3);
    const prep = await prepare(issuerA, chunks[0]!.id, issuerWallet);
    await sendTx(issuerWallet, prep.body); // tab closed before the report
    await prisma.blockchainJob.update({
      where: { id: chunks[0]!.id },
      data: { updatedAt: new Date(Date.now() - 10 * 60_000) },
    });
    await reconcileWalletJobs(true);
    expect(await statuses(batchId)).toEqual(['ISSUED:3']);
    expect(
      (await prisma.blockchainJob.findUniqueOrThrow({ where: { id: chunks[0]!.id } })).status,
    ).toBe('CONFIRMED');
  });

  it('releases a reverted chunk for signing again without marking anything issued', async () => {
    const { issuerWallet } = await setup();
    const { batchId, chunks } = await confirmedBatch(3, 3);
    const prep = await prepare(issuerA, chunks[0]!.id, issuerWallet);
    await sendTx(issuerWallet, prep.body); // the real one is mined
    // A duplicate of it reverts (the registry refuses existing certificates); that hash gets reported
    await provider.send('evm_setAutomine', [false]);
    try {
      const dup = await issuerWallet.sendTransaction({
        to: prep.body.to,
        data: prep.body.data,
        gasLimit: 900_000n,
      });
      await provider.send('evm_mine', []);
      expect((await provider.getTransactionReceipt(dup.hash))?.status).toBe(0);
      const res = await submit(issuerA, chunks[0]!.id, dup.hash);
      expect(res.body.status).toBe('AWAITING_SIGNATURE');
      expect(res.body.lastError).toMatch(/reverted/);
    } finally {
      await provider.send('evm_setAutomine', [true]);
    }
    // Reverted: nothing was marked issued by the failed transaction
    expect(await statuses(batchId)).toEqual(['PENDING:3']);
    // The first transaction really is on-chain: reconciliation applies it
    await prisma.blockchainJob.update({
      where: { id: chunks[0]!.id },
      data: { updatedAt: new Date(Date.now() - 10 * 60_000) },
    });
    await reconcileWalletJobs(true);
    expect(await statuses(batchId)).toEqual(['ISSUED:3']);
  });

  it('hands waiting chunks to the server only after an explicit admin switch', async () => {
    await setup();
    const { batchId, chunks } = await confirmedBatch(4, 2);
    expect(await processNextBlockchainJob(chainClient())).toBe(false);
    const sw = await adminA.put('/api/institution/signing-mode').send({ mode: 'CUSTODIAL' });
    expect(sw.status, sw.text).toBe(200);
    const moved = await prisma.blockchainJob.findMany({
      where: { id: { in: chunks.map((c) => c.id) } },
    });
    expect(moved.every((j) => j.signingMode === 'CUSTODIAL' && j.status === 'QUEUED')).toBe(true);
    while (await processNextBlockchainJob(chainClient()));
    expect(await statuses(batchId)).toEqual(['ISSUED:4']);
  });

  it('handles a 1,000-certificate batch as ceil(1000/50) separately signed chunks', async () => {
    const { issuerWallet } = await setup();
    // Direct inserts: PDF rendering is covered above; this is about chunk volume and chain limits
    const recipient = await prisma.recipient.create({
      data: { institutionId: t.instA.id, fullName: 'Bulk Person', email: 'bulk@example.com' },
    });
    const batch = await prisma.issuanceBatch.create({
      data: {
        institutionId: t.instA.id,
        createdById: t.issuerA.id,
        templateId: MODERN_TEMPLATE_ID,
        fileName: 'big.csv',
        fileSha256: 'b'.repeat(64),
        totalRows: 1000,
        invalidCount: 0,
        status: 'PROCESSING',
      },
    });
    const rows = Array.from({ length: 1000 }, (_, i) => ({
      code: generateCertificateCode(),
      salt: generateSalt(),
      recipientName: 'Bulk Person',
      title: `Bulk ${i}`,
      issueDate: new Date(Date.UTC(2026, 0, 1)),
      dataHash: `0x${randomBytes(32).toString('hex')}`,
      fileHash: `0x${randomBytes(32).toString('hex')}`,
      institutionId: t.instA.id,
      recipientId: recipient.id,
      templateId: MODERN_TEMPLATE_ID,
      issuedById: t.issuerA.id,
      batchId: batch.id,
      batchRowNumber: i + 2,
      status: 'PENDING' as const,
    }));
    await prisma.certificate.createMany({ data: rows });
    const ids = (
      await prisma.certificate.findMany({
        where: { batchId: batch.id },
        orderBy: { batchRowNumber: 'asc' },
        select: { id: true },
      })
    ).map((c) => c.id);
    for (let i = 0; i < ids.length; i += 50) {
      await prisma.blockchainJob.create({
        data: {
          type: 'ISSUE_BATCH',
          certificateIds: ids.slice(i, i + 50),
          status: 'AWAITING_SIGNATURE',
          signingMode: 'WALLET',
          institutionId: t.instA.id,
          maxAttempts: 5,
        },
      });
    }
    const jobs = await prisma.blockchainJob.findMany({
      where: { type: 'ISSUE_BATCH' },
      orderBy: { createdAt: 'asc' },
    });
    expect(jobs).toHaveLength(20);
    expect((await issuerA.get(`/api/batches/${batch.id}`)).body.signing).toMatchObject({
      total: 20,
      awaiting: 20,
    });
    for (const j of jobs) {
      const done = await signChunk(issuerA, j.id, issuerWallet);
      expect(done.status).toBe('CONFIRMED');
    }
    expect(await statuses(batch.id)).toEqual(['ISSUED:1000']);
    expect((await issuerA.get(`/api/batches/${batch.id}`)).body).toMatchObject({
      status: 'COMPLETED',
      successCount: 1000,
    });
  }, 180_000);
});
