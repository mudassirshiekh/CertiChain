import { JsonRpcProvider, Wallet, type HDNodeWallet } from 'ethers';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { env, DEMO_CHAIN_IDS } from '../src/config/env';
import { TEST_CHAIN } from './chain';
import {
  agent,
  certificateInput,
  isoDate,
  loginAs,
  makeApp,
  prisma,
  resetDb,
  seedTenants,
} from './helpers';

/**
 * W7 hardening on the real local chain: rate-limit budgets, concurrent/replayed reports, demo-chain
 * isolation and tenant scoping of the new batch progress.
 */
const app = makeApp();
const provider = new JsonRpcProvider(TEST_CHAIN.rpcUrl, TEST_CHAIN.chainId, {
  staticNetwork: true,
  cacheTimeout: -1,
});
const manager = new Wallet(TEST_CHAIN.issuerManagerKey, provider);
const flags = env as { DEMO_MODE_ENABLED: boolean };

type Signer = Wallet | HDNodeWallet;
type Agent = ReturnType<typeof agent>;
let t: Awaited<ReturnType<typeof seedTenants>>;
let platform: Agent;
let adminA: Agent;
let issuerA: Agent;
let n = 0;

async function funded() {
  const w = Wallet.createRandom().connect(provider);
  await provider.send('hardhat_setBalance', [w.address, '0x56BC75E2D63100000']);
  return w;
}
async function sendTx(w: Signer, tx: { to: string; data: string }) {
  const sent = await w.sendTransaction({ to: tx.to, data: tx.data });
  await sent.wait();
  return sent.hash.toLowerCase();
}
async function authorize(userId: string, w: Signer) {
  const row = await prisma.userWallet.create({
    data: { userId, address: w.address.toLowerCase() },
  });
  const req = await adminA.post('/api/institution/wallet-permissions').send({ walletId: row.id });
  expect(req.status, req.text).toBe(201);
  const prep = await platform.post(`/api/admin/wallet-permissions/${req.body.id}/prepare`);
  const done = await platform
    .post(`/api/admin/wallet-permissions/${req.body.id}/confirm`)
    .send({ txHash: await sendTx(manager, prep.body) });
  expect(done.status, done.text).toBe(200);
}
async function setup() {
  const wallet = await funded();
  await authorize(t.issuerA.id, wallet);
  await authorize(t.adminA.id, await funded());
  expect((await adminA.put('/api/institution/signing-mode').send({ mode: 'WALLET' })).status).toBe(
    200,
  );
  return wallet;
}
async function issue() {
  const res = await issuerA
    .post('/api/certificates')
    .send(certificateInput({ title: `Course ${++n}`, issueDate: isoDate(-1) }));
  expect(res.status, res.text).toBe(201);
  const job = await prisma.blockchainJob.findFirstOrThrow({
    where: { certificateIds: { has: res.body.id } },
  });
  return { cert: res.body as { id: string }, job };
}
const prepare = (who: Agent, jobId: string, w: Signer) =>
  who.post(`/api/anchoring/jobs/${jobId}/transaction`).send({ wallet: w.address });
const submit = (who: Agent, jobId: string, txHash: string) =>
  who.post(`/api/anchoring/jobs/${jobId}/submitted`).send({ txHash });

beforeEach(async () => {
  await resetDb();
  t = await seedTenants();
  await prisma.userWallet.create({
    data: { userId: t.platformAdmin.id, address: manager.address.toLowerCase() },
  });
  platform = await loginAs(app, t.platformAdmin.email);
  adminA = await loginAs(app, t.adminA.email);
  issuerA = await loginAs(app, t.issuerA.email);
});
afterEach(() => {
  flags.DEMO_MODE_ENABLED = false;
  if (!DEMO_CHAIN_IDS.includes(31337)) DEMO_CHAIN_IDS.push(31337);
});

describe('rate limiting', () => {
  it('gives wallet sign-in its own budget, separate from password attempts', async () => {
    const limited = makeApp({ rateLimit: { authMax: 2, walletMax: 3 } });
    const a = agent(limited);
    const w = Wallet.createRandom();
    const challenge = () =>
      a
        .post('/api/auth/wallet/challenge')
        .send({ address: w.address, chainId: 31337, purpose: 'LOGIN' });
    for (let i = 0; i < 3; i++) expect((await challenge()).status).toBe(201);
    expect((await challenge()).status).toBe(429);
    // Wallet attempts used up their own budget only: password sign-in is not locked out by them
    const login = () =>
      a.post('/api/auth/login').send({ email: 'nobody@example.com', password: 'x' });
    expect((await login()).status).toBe(401);
    expect((await login()).status).toBe(401);
    expect((await login()).status).toBe(429);
  });

  it('limits transaction preparation per signed-in user, not per address', async () => {
    const limited = makeApp({ rateLimit: { signingPerMinute: 3 } });
    const issuer = await loginAs(limited, t.issuerA.email);
    const admin = await loginAs(limited, t.adminA.email);
    for (let i = 0; i < 3; i++) expect((await issuer.get('/api/anchoring/jobs')).status).toBe(200);
    expect((await issuer.get('/api/anchoring/jobs')).status).toBe(429);
    expect((await admin.get('/api/anchoring/jobs')).status).toBe(200); // another user, same address
  });
});

describe('transaction replay and concurrency', () => {
  it('confirms exactly once when the same transaction is reported many times at once', async () => {
    const wallet = await setup();
    const { cert, job } = await issue();
    const prep = await prepare(issuerA, job.id, wallet);
    const hash = await sendTx(wallet, prep.body);
    const results = await Promise.all([
      submit(issuerA, job.id, hash),
      submit(issuerA, job.id, hash),
      issuerA.post(`/api/anchoring/jobs/${job.id}/verify`),
      submit(issuerA, job.id, hash),
    ]);
    for (const r of results) expect(r.status, r.text).toBe(200);
    expect((await prisma.certificate.findUniqueOrThrow({ where: { id: cert.id } })).status).toBe(
      'ISSUED',
    );
    expect(await prisma.auditLog.count({ where: { action: 'CERTIFICATE_ANCHORED' } })).toBe(1);
    expect((await prisma.blockchainJob.findUniqueOrThrow({ where: { id: job.id } })).status).toBe(
      'CONFIRMED',
    );
  });

  it('never lets a confirmed transaction confirm a different request', async () => {
    const wallet = await setup();
    const first = await issue();
    const second = await issue();
    const hash = await sendTx(wallet, (await prepare(issuerA, first.job.id, wallet)).body);
    expect((await submit(issuerA, first.job.id, hash)).body.status).toBe('CONFIRMED');

    const replay = await submit(issuerA, second.job.id, hash);
    expect(replay.body.status).toBe('AWAITING_SIGNATURE');
    expect(
      (await prisma.certificate.findUniqueOrThrow({ where: { id: second.cert.id } })).status,
    ).toBe('PENDING');
    // ...and the first, already confirmed, request cannot be reopened by re-reporting
    const again = await submit(issuerA, first.job.id, hash);
    expect(again.status).toBe(409);
  });
});

describe('demo isolation', () => {
  it("refuses to prepare a demo institution's transaction on a chain that is not a test chain", async () => {
    const wallet = await setup();
    const { job } = await issue();
    await prisma.institution.update({ where: { id: t.instA.id }, data: { isDemo: true } });
    flags.DEMO_MODE_ENABLED = true;
    DEMO_CHAIN_IDS.splice(DEMO_CHAIN_IDS.indexOf(31337), 1); // pretend this chain is a production one
    const res = await prepare(issuerA, job.id, wallet);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('DEMO_CHAIN_FORBIDDEN');
  });
});

describe('tenant isolation of bulk progress', () => {
  it("hides another institution's batch, chunks and signing requests", async () => {
    await setup();
    const csv = `recipient_name,recipient_email,title,issue_date\nAda,ada@example.com,Maths,${isoDate(-1)}`;
    const up = await issuerA
      .post('/api/batches/validate')
      .attach('file', Buffer.from(csv), 'a.csv');
    expect(up.status, up.text).toBe(201);
    const issuerB = await loginAs(app, t.issuerB.email);
    expect((await issuerB.get(`/api/batches/${up.body.batch.id}`)).status).toBe(404);
    expect((await issuerB.get('/api/anchoring/jobs')).body.data).toEqual([]);
  });
});
