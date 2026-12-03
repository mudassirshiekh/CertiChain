import { JsonRpcProvider, Wallet, type HDNodeWallet } from 'ethers';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getRegistryReader } from '../src/blockchain/registry-reader';
import { env } from '../src/config/env';
import { reconcileWalletJobs } from '../src/modules/anchoring/anchoring.service';
import { processNextBlockchainJob } from '../src/worker/anchoring';
import { TEST_CHAIN } from './chain';
import {
  agent,
  approvalBody,
  verifyAdminEmail,
  certificateInput,
  chainClient,
  createInstitution,
  createUser,
  loginAs,
  makeApp,
  prisma,
  resetDb,
  seedTenants,
} from './helpers';

/**
 * W5: wallet-signed issuance and revocation on the real local chain. Institution wallets are random
 * test keys funded on the throwaway Hardhat node; the platform manager is Hardhat account #2.
 * Everything the API trusts is read back from the chain.
 */
const app = makeApp();
const provider = new JsonRpcProvider(TEST_CHAIN.rpcUrl, TEST_CHAIN.chainId, {
  staticNetwork: true,
  cacheTimeout: -1,
});
const manager = new Wallet(TEST_CHAIN.issuerManagerKey, provider);
const reader = getRegistryReader()!;
const flags = env as {
  DEMO_MODE_ENABLED: boolean;
  DEMO_AUTO_AUTHORIZE_WALLETS: boolean;
  DEMO_AUTHORIZER_PRIVATE_KEY: string | undefined;
  ATTESTATION_TTL_MINUTES: number;
};

type Signer = Wallet | HDNodeWallet;
let counter = 0;
let t: Awaited<ReturnType<typeof seedTenants>>;
let platform: ReturnType<typeof agent>;
let adminA: ReturnType<typeof agent>;
let issuerA: ReturnType<typeof agent>;

async function funded() {
  const w = Wallet.createRandom().connect(provider);
  await provider.send('hardhat_setBalance', [w.address, '0x56BC75E2D63100000']);
  return w;
}

const link = (userId: string, w: Signer) =>
  prisma.userWallet.create({ data: { userId, address: w.address.toLowerCase() } });

async function sendTx(w: Signer, tx: { to: string; data: string }) {
  const sent = await w.sendTransaction({ to: tx.to, data: tx.data });
  await sent.wait();
  return sent.hash.toLowerCase();
}

/** Mines a transaction that reverts (automine off: the node records the failure instead of refusing it). */
async function sendReverting(w: Signer, tx: { to: string; data: string }) {
  await provider.send('evm_setAutomine', [false]);
  try {
    const sent = await w.sendTransaction({ to: tx.to, data: tx.data, gasLimit: 600_000n });
    await provider.send('evm_mine', []);
    expect((await provider.getTransactionReceipt(sent.hash))?.status).toBe(0);
    return sent.hash.toLowerCase();
  } finally {
    await provider.send('evm_setAutomine', [true]);
  }
}

/** Request → platform admin signs on-chain → API verifies → ACTIVE. */
async function authorize(userId: string, w: Signer, who = adminA) {
  const row = await link(userId, w);
  const req = await who.post('/api/institution/wallet-permissions').send({ walletId: row.id });
  expect(req.status, req.text).toBe(201);
  if (req.body.status === 'ACTIVE') return req.body.id as string;
  const prep = await platform.post(`/api/admin/wallet-permissions/${req.body.id}/prepare`);
  const hash = await sendTx(manager, prep.body);
  const done = await platform
    .post(`/api/admin/wallet-permissions/${req.body.id}/confirm`)
    .send({ txHash: hash });
  expect(done.status, done.text).toBe(200);
  return req.body.id as string;
}

async function walletMode(who = adminA) {
  const res = await who.put('/api/institution/signing-mode').send({ mode: 'WALLET' });
  expect(res.status, res.text).toBe(200);
}

const jobFor = (certificateId: string) =>
  prisma.blockchainJob.findFirstOrThrow({
    where: { certificateIds: { has: certificateId } },
    orderBy: { createdAt: 'desc' },
  });

async function issue(who = issuerA) {
  const res = await who
    .post('/api/certificates')
    .send(certificateInput({ title: `Course ${++counter}` }));
  expect(res.status, res.text).toBe(201);
  return { cert: res.body, job: await jobFor(res.body.id) };
}

const prepare = (who: ReturnType<typeof agent>, jobId: string, w: Signer) =>
  who.post(`/api/anchoring/jobs/${jobId}/transaction`).send({ wallet: w.address });
const submit = (who: ReturnType<typeof agent>, jobId: string, txHash: string) =>
  who.post(`/api/anchoring/jobs/${jobId}/submitted`).send({ txHash });

beforeEach(async () => {
  await resetDb();
  t = await seedTenants();
  const platformWallet = await link(t.platformAdmin.id, manager);
  void platformWallet;
  platform = await loginAs(app, t.platformAdmin.email);
  adminA = await loginAs(app, t.adminA.email);
  issuerA = await loginAs(app, t.issuerA.email);
  flags.DEMO_MODE_ENABLED = false;
  flags.DEMO_AUTO_AUTHORIZE_WALLETS = false;
  flags.ATTESTATION_TTL_MINUTES = 30;
});
afterEach(() => {
  flags.DEMO_MODE_ENABLED = false;
  flags.DEMO_AUTO_AUTHORIZE_WALLETS = false;
  flags.DEMO_AUTHORIZER_PRIVATE_KEY = undefined;
  flags.ATTESTATION_TTL_MINUTES = 30;
});

/** Institution A in wallet mode with an authorised issuer wallet and an authorised admin wallet. */
async function setup() {
  const issuerWallet = await funded();
  const adminWallet = await funded();
  await authorize(t.issuerA.id, issuerWallet);
  await authorize(t.adminA.id, adminWallet);
  await walletMode();
  return { issuerWallet, adminWallet };
}

describe('wallet-signed issuance', () => {
  it('prepares, signs, and confirms only after the chain proves it (and the server never signs)', async () => {
    const { issuerWallet } = await setup();
    const { cert, job } = await issue();
    expect(job).toMatchObject({
      status: 'AWAITING_SIGNATURE',
      signingMode: 'WALLET',
      type: 'ISSUE',
    });
    expect(job.institutionId).toBe(t.instA.id);

    // The server's own worker must never pick it up
    expect(await processNextBlockchainJob(chainClient())).toBe(false);
    expect((await prisma.certificate.findUniqueOrThrow({ where: { id: cert.id } })).status).toBe(
      'PENDING',
    );

    const prep = await prepare(issuerA, job.id, issuerWallet);
    expect(prep.status, prep.text).toBe(200);
    expect(prep.body).toMatchObject({
      chainId: TEST_CHAIN.chainId,
      to: TEST_CHAIN.registryAddress.toLowerCase(),
      wallet: issuerWallet.address.toLowerCase(),
    });
    expect(new Date(prep.body.deadline).getTime()).toBeGreaterThan(Date.now());

    // Preparing alone changes nothing
    expect((await jobFor(cert.id)).status).toBe('AWAITING_SIGNATURE');

    const hash = await sendTx(issuerWallet, prep.body);
    const done = await submit(issuerA, job.id, hash);
    expect(done.status, done.text).toBe(200);
    expect(done.body).toMatchObject({
      status: 'CONFIRMED',
      txHash: hash,
      signerAddress: issuerWallet.address.toLowerCase(),
    });
    expect(done.body.certificate).toMatchObject({ status: 'ISSUED' });
    expect(done.body.certificate.blockNumber).toBeGreaterThan(0);

    const detail = await issuerA.get(`/api/certificates/${cert.id}`);
    expect(detail.body.status).toBe('ISSUED');
    expect(detail.body.blockchain.txHash).toBe(hash);
    expect(detail.body.anchoring).toMatchObject({
      signingMode: 'WALLET',
      signerAddress: issuerWallet.address.toLowerCase(),
    });

    const record = await reader.getCertificate(
      (await import('@certichain/shared')).certIdHash(cert.code),
    );
    expect(record.issuedAt).toBeGreaterThan(0n);
    const pub = await request(app).get(`/api/public/verify/certificates/${cert.code}`);
    expect(pub.body.certificate.status).toBe('VALID');
    const audit = await prisma.auditLog.findFirst({ where: { action: 'CERTIFICATE_ANCHORED' } });
    expect(audit?.metadata).toMatchObject({
      signer: issuerWallet.address.toLowerCase(),
      mode: 'WALLET',
      txHash: hash,
    });
    expect(
      await prisma.auditLog.count({ where: { action: 'CERTIFICATE_ATTESTATION_ISSUED' } }),
    ).toBe(1);
    expect(
      await prisma.auditLog.count({ where: { action: 'CERTIFICATE_SIGNATURE_SUBMITTED' } }),
    ).toBe(1);
  });

  it('keeps server signing working for institutions that did not choose wallet mode', async () => {
    await setup();
    const b = await loginAs(app, t.issuerB.email);
    const created = await b
      .post('/api/certificates')
      .send(certificateInput({ title: `Course ${++counter}` }));
    expect(created.status).toBe(201);
    const job = await jobFor(created.body.id);
    expect(job).toMatchObject({ status: 'QUEUED', signingMode: 'CUSTODIAL', institutionId: null });
    const client = chainClient();
    while (await processNextBlockchainJob(client)) {
      /* drain */
    }
    expect(
      (await prisma.certificate.findUniqueOrThrow({ where: { id: created.body.id } })).status,
    ).toBe('ISSUED');
  });

  it('only prepares for a linked wallet with an ACTIVE permission, owned by the signed-in user', async () => {
    const { issuerWallet, adminWallet } = await setup();
    const { job } = await issue();
    const stranger = await funded();
    expect((await prepare(issuerA, job.id, stranger)).body.error.code).toBe('WALLET_NOT_LINKED');
    // Someone else's authorised wallet cannot be used by this user
    expect((await prepare(issuerA, job.id, adminWallet)).body.error.code).toBe('WALLET_NOT_LINKED');
    // Linked but never authorised
    const unauthorised = await funded();
    await link(t.issuerA.id, unauthorised);
    const noPerm = await prepare(issuerA, job.id, unauthorised);
    expect(noPerm.status).toBe(403);
    expect(noPerm.body.error.code).toBe('WALLET_NOT_AUTHORIZED');
    // Anonymous
    expect(
      (
        await agent(app)
          .post(`/api/anchoring/jobs/${job.id}/transaction`)
          .send({ wallet: issuerWallet.address })
      ).status,
    ).toBe(401);
    // Invalid input
    expect(
      (await issuerA.post(`/api/anchoring/jobs/${job.id}/transaction`).send({ wallet: 'nope' }))
        .status,
    ).toBe(400);
    expect((await submit(issuerA, job.id, '0x12')).status).toBe(400);
  });

  it('is tenant-isolated: another institution cannot see, prepare or submit this job', async () => {
    const { issuerWallet } = await setup();
    const { job } = await issue();
    const adminB = await loginAs(app, t.adminB.email);
    for (const res of [
      await adminB.get(`/api/anchoring/jobs/${job.id}`),
      await prepare(adminB, job.id, issuerWallet),
      await submit(adminB, job.id, `0x${'1'.repeat(64)}`),
      await adminB.post(`/api/anchoring/jobs/${job.id}/verify`),
    ]) {
      expect(res.status).toBe(404);
    }
    expect((await adminB.get('/api/anchoring/jobs')).body.data).toEqual([]);
    expect((await issuerA.get('/api/anchoring/jobs')).body.data).toHaveLength(1);
  });

  it('a platform co-signature cannot be used by another wallet (front-running): the transaction reverts and nothing is applied', async () => {
    const { issuerWallet } = await setup();
    const thief = await funded();
    await authorize(t.issuerA.id, thief); // even a fully authorised colleague wallet
    const { cert, job } = await issue();
    const prep = await prepare(issuerA, job.id, issuerWallet);
    const hash = await sendReverting(thief, prep.body);
    const res = await submit(issuerA, job.id, hash);
    expect(res.body.status).toBe('AWAITING_SIGNATURE');
    expect(res.body.lastError).toMatch(/reverted/);
    expect((await prisma.certificate.findUniqueOrThrow({ where: { id: cert.id } })).status).toBe(
      'PENDING',
    );
    // The honest wallet can still sign: a fresh prepare issues a new co-signature
    const again = await prepare(issuerA, job.id, issuerWallet);
    const ok = await submit(issuerA, job.id, await sendTx(issuerWallet, again.body));
    expect(ok.body.status).toBe('CONFIRMED');
  });

  it('rejects an expired co-signature and lets the user sign again', async () => {
    const { issuerWallet } = await setup();
    // Many mined blocks push the node's clock ahead of wall time (the API computes deadlines from
    // wall time), so size the short TTL to cover that lead and then jump past it.
    const lead =
      Number((await provider.getBlock('latest'))!.timestamp) - Math.floor(Date.now() / 1000);
    const ttlMinutes = Math.max(1, Math.ceil((lead + 30) / 60));
    flags.ATTESTATION_TTL_MINUTES = ttlMinutes;
    const { job } = await issue();
    const stale = await prepare(issuerA, job.id, issuerWallet);
    expect(stale.status, JSON.stringify(stale.body)).toBe(200);
    await provider.send('evm_increaseTime', [ttlMinutes * 60 + 120]);
    await provider.send('evm_mine', []);
    const hash = await sendReverting(issuerWallet, stale.body);
    const res = await submit(issuerA, job.id, hash);
    expect(res.body.status).toBe('AWAITING_SIGNATURE');
    flags.ATTESTATION_TTL_MINUTES = ttlMinutes + 30;
    const fresh = await prepare(issuerA, job.id, issuerWallet);
    expect(fresh.status, JSON.stringify(fresh.body)).toBe(200);
    expect(
      (await submit(issuerA, job.id, await sendTx(issuerWallet, fresh.body))).body.status,
    ).toBe('CONFIRMED');
  });

  it('cannot replay: a confirmed job refuses new preparation and the same calldata reverts', async () => {
    const { issuerWallet } = await setup();
    const { job } = await issue();
    const prep = await prepare(issuerA, job.id, issuerWallet);
    await submit(issuerA, job.id, await sendTx(issuerWallet, prep.body));
    const again = await prepare(issuerA, job.id, issuerWallet);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('NOT_AWAITING_SIGNATURE');
    const replayHash = await sendReverting(issuerWallet, prep.body);
    expect((await submit(issuerA, job.id, replayHash)).status).toBe(409);
  });

  it('refuses transactions that are not for this certificate or not for this registry', async () => {
    const { issuerWallet } = await setup();
    const one = await issue();
    const two = await issue();
    const prepTwo = await prepare(issuerA, two.job.id, issuerWallet);
    const hashTwo = await sendTx(issuerWallet, prepTwo.body);

    // Job one claims job two's (valid) transaction
    const wrong = await submit(issuerA, one.job.id, hashTwo);
    expect(wrong.body.status).toBe('AWAITING_SIGNATURE');
    expect(wrong.body.lastError).toMatch(/does not match/);
    expect(
      (await prisma.certificate.findUniqueOrThrow({ where: { id: one.cert.id } })).status,
    ).toBe('PENDING');
    expect(
      (await prisma.certificate.findUniqueOrThrow({ where: { id: two.cert.id } })).status,
    ).toBe('PENDING');

    // A plain transfer is not a registry transaction
    const plain = await issuerWallet.sendTransaction({
      to: Wallet.createRandom().address,
      value: 1n,
    });
    await plain.wait();
    const notRegistry = await submit(issuerA, one.job.id, plain.hash);
    expect(notRegistry.body.status).toBe('AWAITING_SIGNATURE');
    expect(notRegistry.body.lastError).toMatch(/not sent to the CertiChain registry/);

    // The right transaction for job two still works
    expect((await submit(issuerA, two.job.id, hashTwo)).body.status).toBe('CONFIRMED');
  });

  it('refuses a transaction signed by a wallet whose permission was removed', async () => {
    const { issuerWallet } = await setup();
    const { cert, job } = await issue();
    const prep = await prepare(issuerA, job.id, issuerWallet);
    const hash = await sendTx(issuerWallet, prep.body);
    await prisma.walletPermission.updateMany({
      where: { address: issuerWallet.address.toLowerCase() },
      data: { status: 'PENDING_REVOKE' },
    });
    const res = await submit(issuerA, job.id, hash);
    expect(res.body.status).toBe('AWAITING_SIGNATURE');
    expect(res.body.lastError).toMatch(/not authorised/);
    expect((await prisma.certificate.findUniqueOrThrow({ where: { id: cert.id } })).status).toBe(
      'PENDING',
    );
    expect((await prepare(issuerA, job.id, issuerWallet)).body.error.code).toBe(
      'WALLET_NOT_AUTHORIZED',
    );
  });

  it('keeps a not-yet-mined transaction pending, then confirms it; an unknown hash is released after the grace period', async () => {
    const { issuerWallet } = await setup();
    const { job } = await issue();
    const prep = await prepare(issuerA, job.id, issuerWallet);
    await provider.send('evm_setAutomine', [false]);
    let hash: string;
    try {
      const sent = await issuerWallet.sendTransaction({ to: prep.body.to, data: prep.body.data });
      hash = sent.hash.toLowerCase();
      const pending = await submit(issuerA, job.id, hash);
      expect(pending.body.status).toBe('SUBMITTED');
      expect(
        (await prisma.certificate.findFirstOrThrow({ where: { id: { in: job.certificateIds } } }))
          .status,
      ).toBe('PENDING');
      await provider.send('evm_mine', []);
    } finally {
      await provider.send('evm_setAutomine', [true]);
    }
    expect((await issuerA.post(`/api/anchoring/jobs/${job.id}/verify`)).body.status).toBe(
      'CONFIRMED',
    );

    // A hash the node has never seen: pending first, released once it is clearly gone
    const second = await issue();
    const unknown = `0x${'ab'.repeat(32)}`;
    expect((await submit(issuerA, second.job.id, unknown)).body.status).toBe('SUBMITTED');
    await prisma.blockchainJob.update({
      where: { id: second.job.id },
      data: { submittedAt: new Date(Date.now() - 10 * 60_000) },
    });
    const released = await issuerA.post(`/api/anchoring/jobs/${second.job.id}/verify`);
    expect(released.body.status).toBe('AWAITING_SIGNATURE');
    expect(released.body.lastError).toMatch(/not found on-chain/);
  });

  it('recovers when the browser closed after sending: the reconciler finds the transaction on-chain', async () => {
    const { issuerWallet } = await setup();
    const { cert, job } = await issue();
    const prep = await prepare(issuerA, job.id, issuerWallet);
    const hash = await sendTx(issuerWallet, prep.body); // never reported to the API
    await prisma.blockchainJob.update({
      where: { id: job.id },
      data: { updatedAt: new Date(Date.now() - 10 * 60_000) },
    });
    await prisma.$executeRaw`UPDATE blockchain_jobs SET updated_at = ${new Date(Date.now() - 10 * 60_000)} WHERE id = ${job.id}::uuid`;
    await reconcileWalletJobs(true);
    const after = await jobFor(cert.id);
    expect(after).toMatchObject({ status: 'CONFIRMED', txHash: hash });
    expect((await prisma.certificate.findUniqueOrThrow({ where: { id: cert.id } })).status).toBe(
      'ISSUED',
    );
  });

  it('blocks suspended institutions and sessions of suspended tenants', async () => {
    const { issuerWallet } = await setup();
    const { job } = await issue();

    // On-chain suspension
    const sus = await platform
      .patch(`/api/admin/institutions/${t.instA.id}/status`)
      .send({ status: 'SUSPENDED', reason: 'Compliance review' });
    expect(sus.status).toBe(200);
    expect((await prepare(issuerA, job.id, issuerWallet)).status).toBe(401); // suspended: sessions end
  });

  it('switching back to server signing is explicit: waiting jobs move to the server, in-flight ones block it', async () => {
    const { issuerWallet } = await setup();
    const waiting = await issue();
    const prep = await prepare(issuerA, waiting.job.id, issuerWallet);
    const inflight = await issue();
    const prep2 = await prepare(issuerA, inflight.job.id, issuerWallet);
    await provider.send('evm_setAutomine', [false]);
    try {
      const sent = await issuerWallet.sendTransaction({ to: prep2.body.to, data: prep2.body.data });
      await submit(issuerA, inflight.job.id, sent.hash);
      const blocked = await adminA.put('/api/institution/signing-mode').send({ mode: 'CUSTODIAL' });
      expect(blocked.status).toBe(409);
      expect(blocked.body.error.code).toBe('WALLET_JOBS_IN_FLIGHT');
      await provider.send('evm_mine', []);
    } finally {
      await provider.send('evm_setAutomine', [true]);
    }
    await issuerA.post(`/api/anchoring/jobs/${inflight.job.id}/verify`);
    void prep;
    const back = await adminA.put('/api/institution/signing-mode').send({ mode: 'CUSTODIAL' });
    expect(back.status, back.text).toBe(200);
    const moved = await prisma.blockchainJob.findUniqueOrThrow({ where: { id: waiting.job.id } });
    expect(moved).toMatchObject({
      status: 'QUEUED',
      signingMode: 'CUSTODIAL',
      institutionId: null,
    });
    const audit = await prisma.auditLog.findFirst({
      where: { action: 'INSTITUTION_SIGNING_MODE_CHANGED' },
      orderBy: { createdAt: 'desc' },
    });
    expect(audit?.metadata).toMatchObject({ to: 'CUSTODIAL', jobsHandedToServer: 1 });
  });
});

describe('wallet-signed revocation', () => {
  it('revokes on-chain with an authorised admin wallet; issuers cannot', async () => {
    const { issuerWallet, adminWallet } = await setup();
    const { cert, job } = await issue();
    const prep = await prepare(issuerA, job.id, issuerWallet);
    await submit(issuerA, job.id, await sendTx(issuerWallet, prep.body));

    const revoke = await adminA
      .post(`/api/certificates/${cert.id}/revoke`)
      .send({ reason: 'Issued in error' });
    expect(revoke.status, revoke.text).toBe(200);
    const revokeJob = await jobFor(cert.id);
    expect(revokeJob).toMatchObject({
      type: 'REVOKE',
      status: 'AWAITING_SIGNATURE',
      signingMode: 'WALLET',
    });
    expect(await processNextBlockchainJob(chainClient())).toBe(false); // the server relayer stays out of it

    // An issuer wallet has no REVOKE permission, and the role cannot revoke
    expect((await prepare(issuerA, revokeJob.id, issuerWallet)).status).toBe(403);

    const rp = await prepare(adminA, revokeJob.id, adminWallet);
    expect(rp.status, rp.text).toBe(200);
    const hash = await sendTx(adminWallet, rp.body);
    const done = await submit(adminA, revokeJob.id, hash);
    expect(done.body).toMatchObject({
      status: 'CONFIRMED',
      signerAddress: adminWallet.address.toLowerCase(),
    });
    const stored = await prisma.certificate.findUniqueOrThrow({ where: { id: cert.id } });
    expect(stored).toMatchObject({ status: 'REVOKED', revokeTxHash: hash });
    expect(stored.revokeConfirmedAt).not.toBeNull();
    const mined = await provider.getTransactionReceipt(hash);
    expect(stored.revokeBlockNumber).toBe(BigInt(mined!.blockNumber));
    expect(stored.revokeBlockNumber).not.toBe(stored.blockNumber);
    const pub = await request(app).get(`/api/public/verify/certificates/${cert.code}`);
    expect(pub.body.certificate.status).toBe('REVOKED');
  });

  it('a certificate revoked before it was anchored needs no transaction', async () => {
    const { adminWallet } = await setup();
    const { cert } = await issue();
    await adminA
      .post(`/api/certificates/${cert.id}/revoke`)
      .send({ reason: 'Mistake before anchoring' });
    const jobs = await prisma.blockchainJob.findMany({
      where: { certificateIds: { has: cert.id } },
      orderBy: { createdAt: 'asc' },
    });
    const revokeJob = jobs.find((j) => j.type === 'REVOKE')!;
    const res = await prepare(adminA, revokeJob.id, adminWallet);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('NOTHING_TO_DO');
    expect(
      (await prisma.blockchainJob.findUniqueOrThrow({ where: { id: revokeJob.id } })).status,
    ).toBe('CONFIRMED');
  });
});

describe('sandbox (demo) wallet authorisation', () => {
  async function demoInstitution() {
    flags.DEMO_MODE_ENABLED = true;
    const a = agent(app);
    const res = await a.post('/api/auth/register').send({
      institution: { name: 'Sandbox Academy', contactEmail: 'office@sandbox.test' },
      admin: { name: 'Sam Sandbox', email: 'sam@sandbox.test', password: 'correct-horse-battery' },
    });
    expect(res.status, res.text).toBe(201);
    return { a, userId: res.body.user.id as string };
  }

  it('authorises a demo institution wallet automatically on the local chain, with full verification', async () => {
    const { a, userId } = await demoInstitution();
    flags.DEMO_AUTO_AUTHORIZE_WALLETS = true;
    flags.DEMO_AUTHORIZER_PRIVATE_KEY = TEST_CHAIN.issuerManagerKey;
    const w = await funded();
    const row = await link(userId, w);
    const res = await a.post('/api/institution/wallet-permissions').send({ walletId: row.id });
    expect(res.status, res.text).toBe(201);
    expect(res.body.status).toBe('ACTIVE');
    expect((await reader.walletAuthorization(w.address)).permissions).toBe(3);
    const audit = await prisma.auditLog.findFirst({
      where: { action: 'WALLET_PERMISSION_CHANGED', entityId: res.body.id },
      orderBy: { createdAt: 'desc' },
    });
    expect(audit?.metadata).toMatchObject({ reason: 'DEMO_AUTO_AUTHORIZED' });

    // ... and the demo user completes the whole wallet workflow without the platform admin
    expect((await a.put('/api/institution/signing-mode').send({ mode: 'WALLET' })).status).toBe(
      200,
    );
    const created = await a
      .post('/api/certificates')
      .send(certificateInput({ title: `Course ${++counter}` }));
    const job = await jobFor(created.body.id);
    const prep = await prepare(a, job.id, w);
    expect(prep.status, prep.text).toBe(200);
    const done = await submit(a, job.id, await sendTx(w, prep.body));
    expect(done.body.status).toBe('CONFIRMED');
    const pub = await request(app).get(`/api/public/verify/certificates/${created.body.code}`);
    expect(pub.body.certificate).toMatchObject({ status: 'VALID', demo: true });
  });

  it('never auto-authorises production institutions, and stays off unless configured', async () => {
    // Production institution, feature on: still waits for the platform admin
    flags.DEMO_MODE_ENABLED = true;
    flags.DEMO_AUTO_AUTHORIZE_WALLETS = true;
    flags.DEMO_AUTHORIZER_PRIVATE_KEY = TEST_CHAIN.issuerManagerKey;
    const w = await funded();
    const row = await link(t.issuerA.id, w);
    const res = await adminA.post('/api/institution/wallet-permissions').send({ walletId: row.id });
    expect(res.body.status).toBe('PENDING_GRANT');
    expect((await reader.walletAuthorization(w.address)).permissions).toBe(0);

    // Demo institution, feature off: also waits
    flags.DEMO_AUTO_AUTHORIZE_WALLETS = false;
    const { a, userId } = await demoInstitution();
    const w2 = await funded();
    const row2 = await link(userId, w2);
    const res2 = await a.post('/api/institution/wallet-permissions').send({ walletId: row2.id });
    expect(res2.body.status).toBe('PENDING_GRANT');
  });

  it('keeps demo restrictions: with Demo Mode off a demo institution cannot prepare transactions', async () => {
    const { a, userId } = await demoInstitution();
    flags.DEMO_AUTO_AUTHORIZE_WALLETS = true;
    flags.DEMO_AUTHORIZER_PRIVATE_KEY = TEST_CHAIN.issuerManagerKey;
    const w = await funded();
    const row = await link(userId, w);
    await a.post('/api/institution/wallet-permissions').send({ walletId: row.id });
    await a.put('/api/institution/signing-mode').send({ mode: 'WALLET' }).expect(200);
    const created = await a
      .post('/api/certificates')
      .send(certificateInput({ title: `Course ${++counter}` }));
    const job = await jobFor(created.body.id);
    flags.DEMO_MODE_ENABLED = false;
    const res = await prepare(a, job.id, w);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('DEMO_MODE_DISABLED');
  });

  it('refuses the sandbox authoriser setting outside the local chain', async () => {
    const { envSchema } = await import('../src/config/env');
    const base = {
      DATABASE_URL: 'postgresql://u:p@localhost:5432/x',
      DEMO_MODE_ENABLED: 'true',
      DEMO_AUTO_AUTHORIZE_WALLETS: 'true',
      DEMO_AUTHORIZER_PRIVATE_KEY: TEST_CHAIN.issuerManagerKey,
    };
    expect(envSchema.safeParse({ ...base, CHAIN_ID: '97' }).success).toBe(false);
    expect(envSchema.safeParse({ ...base, CHAIN_ID: '31337' }).success).toBe(true);
    expect(
      envSchema.safeParse({ ...base, CHAIN_ID: '31337', DEMO_MODE_ENABLED: 'false' }).success,
    ).toBe(false);
    void createInstitution;
    void createUser;
  });
});

describe('suspension while a wallet transaction is in flight', () => {
  it('does not complete issuance until the institution is reinstated', async () => {
    const { issuerWallet } = await setup();
    const { cert, job } = await issue();
    const prep = await prepare(issuerA, job.id, issuerWallet);
    expect(prep.status, prep.text).toBe(200);

    await provider.send('evm_setAutomine', [false]);
    try {
      const sent = await issuerWallet.sendTransaction({ to: prep.body.to, data: prep.body.data });
      await submit(issuerA, job.id, sent.hash.toLowerCase());
      await platform
        .patch(`/api/admin/institutions/${t.instA.id}/status`)
        .send({ status: 'SUSPENDED', reason: 'Compliance review' })
        .expect(200);
      await provider.send('evm_mine', []);
      await sent.wait();
    } finally {
      await provider.send('evm_setAutomine', [true]);
    }

    const status = async () => ({
      job: await jobFor(cert.id),
      certificate: await prisma.certificate.findUniqueOrThrow({ where: { id: cert.id } }),
    });
    await reconcileWalletJobs(false);
    const held = await status();
    expect(held.certificate.status).toBe('PENDING');
    expect(held.job.status).toBe('SUBMITTED');
    expect(held.job.lastError).toContain('Held');

    await verifyAdminEmail(t.instA.id);
    await platform
      .patch(`/api/admin/institutions/${t.instA.id}/status`)
      .send(await approvalBody(t.instA.id))
      .expect(200);
    await reconcileWalletJobs(false);
    const done = await status();
    expect(done.certificate.status).toBe('ISSUED');
    expect(done.job.status).toBe('CONFIRMED');
  });
});
