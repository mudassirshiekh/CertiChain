import { certIdHash } from '@certichain/shared';
import { JsonRpcProvider, Wallet, type HDNodeWallet } from 'ethers';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createRegistryReader, getRegistryReader } from '../src/blockchain/registry-reader';
import { createChainClient } from '../src/blockchain/client';
import {
  findIsolationViolations,
  getRegistryContext,
  resetIsolationCache,
  targetOfRecord,
} from '../src/blockchain/registries';
import { env } from '../src/config/env';
import { processNextBlockchainJob } from '../src/worker/anchoring';
import { generatePendingDocuments } from '../src/worker/documents';
import { TEST_CHAIN } from './chain';
import {
  agent,
  certificateInput,
  chainClient,
  isoDate,
  loginAs,
  makeApp,
  PASSWORD,
  prisma,
  resetDb,
  seedTenants,
} from './helpers';

/**
 * Two distinct registry deployments on the local chain: production (0x5FbD…) and sandbox (0xe7f1…),
 * each with its own relayer, issuer manager and attester. Everything below runs real transactions.
 */
const app = makeApp();
const provider = new JsonRpcProvider(TEST_CHAIN.rpcUrl, TEST_CHAIN.chainId, {
  staticNetwork: true,
  cacheTimeout: -1,
});
const prodManager = new Wallet(TEST_CHAIN.issuerManagerKey, provider);
const prodReader = getRegistryReader()!;
const sandboxReader = createRegistryReader({
  rpcUrl: TEST_CHAIN.rpcUrl,
  chainId: TEST_CHAIN.chainId,
  registryAddress: TEST_CHAIN.sandboxRegistryAddress,
  confirmations: 1,
  deployBlock: 0,
});

type Mutable = Record<string, unknown>;
const cfg = env as unknown as Mutable;
const SANDBOX_ENV = {
  DEMO_MODE_ENABLED: true,
  DEMO_AUTO_AUTHORIZE_WALLETS: true,
  DEMO_AUTHORIZER_PRIVATE_KEY: TEST_CHAIN.sandboxManagerKey,
  SANDBOX_CHAIN_ID: TEST_CHAIN.chainId,
  SANDBOX_RPC_URL: TEST_CHAIN.rpcUrl,
  SANDBOX_REGISTRY_ADDRESS: TEST_CHAIN.sandboxRegistryAddress,
  SANDBOX_ISSUER_PRIVATE_KEY: TEST_CHAIN.sandboxIssuerKey,
  SANDBOX_ATTESTER_PRIVATE_KEY: TEST_CHAIN.sandboxAttesterKey,
};
const ORIGINAL = Object.fromEntries(Object.keys(SANDBOX_ENV).map((k) => [k, cfg[k]]));

type Signer = Wallet | HDNodeWallet;
type Agent = ReturnType<typeof agent>;
let t: Awaited<ReturnType<typeof seedTenants>>;
let platform: Agent;
let adminA: Agent;
let counter = 0;

const enableSandbox = () => {
  Object.assign(cfg, SANDBOX_ENV);
  resetIsolationCache();
};
beforeEach(async () => {
  await resetDb();
  t = await seedTenants();
  await prisma.userWallet.create({
    data: { userId: t.platformAdmin.id, address: prodManager.address.toLowerCase() },
  });
  platform = await loginAs(app, t.platformAdmin.email);
  adminA = await loginAs(app, t.adminA.email);
  enableSandbox();
});
afterEach(() => {
  Object.assign(cfg, ORIGINAL);
  resetIsolationCache();
});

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
const prepare = (who: Agent, jobId: string, w: Signer) =>
  who.post(`/api/anchoring/jobs/${jobId}/transaction`).send({ wallet: w.address });
const submit = (who: Agent, jobId: string, txHash: string) =>
  who.post(`/api/anchoring/jobs/${jobId}/submitted`).send({ txHash });

/** A production institution (Alpha) with an authorised wallet in wallet-signing mode. */
async function productionWalletSetup() {
  const wallet = await funded();
  const row = await prisma.userWallet.create({
    data: { userId: t.adminA.id, address: wallet.address.toLowerCase() },
  });
  const req = await adminA.post('/api/institution/wallet-permissions').send({ walletId: row.id });
  expect(req.status, req.text).toBe(201);
  expect(req.body.status).toBe('PENDING_GRANT'); // production is never auto-authorised
  const prep = await platform.post(`/api/admin/wallet-permissions/${req.body.id}/prepare`);
  expect(prep.body.to.toLowerCase()).toBe(prodReader.registryAddress);
  const done = await platform
    .post(`/api/admin/wallet-permissions/${req.body.id}/confirm`)
    .send({ txHash: await sendTx(prodManager, prep.body) });
  expect(done.status, done.text).toBe(200);
  expect((await adminA.put('/api/institution/signing-mode').send({ mode: 'WALLET' })).status).toBe(
    200,
  );
  return wallet;
}

/** A demo institution registered through the API (Demo Mode on, sandbox configured). */
async function registerDemo(signingMode: 'WALLET' | 'CUSTODIAL' = 'WALLET') {
  const a = agent(app);
  const email = `demo${++counter}@sandbox.test`;
  const res = await a.post('/api/auth/register').send({
    institution: { name: `Sandbox College ${counter}`, contactEmail: `office-${email}` },
    admin: { name: 'Sam Sandbox', email, password: PASSWORD },
  });
  expect(res.status, res.text).toBe(201);
  const inst = await prisma.institution.findUniqueOrThrow({
    where: { id: res.body.institution.id },
  });
  let wallet: Wallet | HDNodeWallet | null = null;
  if (signingMode === 'WALLET') {
    wallet = await funded();
    const row = await prisma.userWallet.create({
      data: { userId: res.body.user.id, address: wallet.address.toLowerCase() },
    });
    const req = await a.post('/api/institution/wallet-permissions').send({ walletId: row.id });
    expect(req.status, req.text).toBe(201);
    expect(req.body.status).toBe('ACTIVE'); // sandbox-only automatic authorisation
    expect((await a.put('/api/institution/signing-mode').send({ mode: 'WALLET' })).status).toBe(
      200,
    );
  }
  return { a, inst, wallet, userId: res.body.user.id as string };
}

async function issue(a: Agent) {
  const res = await a
    .post('/api/certificates')
    .send(certificateInput({ title: `Course ${++counter}`, issueDate: isoDate(-1) }));
  expect(res.status, res.text).toBe(201);
  const job = await prisma.blockchainJob.findFirstOrThrow({
    where: { certificateIds: { has: res.body.id } },
    orderBy: { createdAt: 'desc' },
  });
  return { cert: res.body as { id: string; code: string }, job };
}

describe('routing: every institution is bound to one registry', () => {
  it('binds new demo institutions to the sandbox registry and everyone else to production', async () => {
    const { inst } = await registerDemo('CUSTODIAL');
    expect(inst).toMatchObject({ isDemo: true, registryTarget: 'SANDBOX' });
    expect(
      (await prisma.institution.findUniqueOrThrow({ where: { id: t.instA.id } })).registryTarget,
    ).toBe('PRODUCTION');
    // Demo Mode off: nothing new is routed to the sandbox
    cfg.DEMO_MODE_ENABLED = false;
    const a = agent(app);
    const res = await a.post('/api/auth/register').send({
      institution: { name: 'Plain College', contactEmail: 'office@plain.test' },
      admin: { name: 'Pat', email: 'pat@plain.test', password: PASSWORD },
    });
    expect(
      (await prisma.institution.findUniqueOrThrow({ where: { id: res.body.institution.id } }))
        .registryTarget,
    ).toBe('PRODUCTION');
  });

  it('never lets a non-demo institution use the sandbox (database rule)', async () => {
    await expect(
      prisma.institution.update({ where: { id: t.instA.id }, data: { registryTarget: 'SANDBOX' } }),
    ).rejects.toThrow();
    // Not at creation either (the identity guard only covers changes)
    await expect(
      prisma.institution.create({
        data: {
          id: '00000000-0000-4000-8000-000000000555',
          name: 'Plain Sandbox Attempt',
          slug: 'plain-sandbox-attempt',
          contactEmail: 'plain@example.com',
          onchainIssuerId: `0x${'9'.repeat(64)}`,
          registryTarget: 'SANDBOX',
        },
      }),
    ).rejects.toThrow();
  });

  it('keeps existing demo institutions on the registry they already use', async () => {
    cfg.SANDBOX_REGISTRY_ADDRESS = undefined; // sandbox not configured yet
    cfg.SANDBOX_CHAIN_ID = undefined;
    const before = await registerDemo('CUSTODIAL');
    expect(before.inst.registryTarget).toBe('PRODUCTION');
    enableSandbox();
    expect(
      (await prisma.institution.findUniqueOrThrow({ where: { id: before.inst.id } }))
        .registryTarget,
    ).toBe('PRODUCTION');
  });

  it("fails closed when a sandbox institution's registry is not configured (never falls back)", async () => {
    const { a, inst } = await registerDemo('CUSTODIAL');
    cfg.SANDBOX_REGISTRY_ADDRESS = undefined;
    cfg.SANDBOX_CHAIN_ID = undefined;
    await expect(getRegistryContext(inst.registryTarget)).rejects.toMatchObject({
      code: 'SANDBOX_NOT_CONFIGURED',
    });
    // and wallet preparation reports it instead of using production
    enableSandbox();
    const w = await registerDemo('WALLET');
    const { job } = await issue(w.a);
    cfg.SANDBOX_REGISTRY_ADDRESS = undefined;
    cfg.SANDBOX_CHAIN_ID = undefined;
    const res = await prepare(w.a, job.id, w.wallet!);
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('SANDBOX_NOT_CONFIGURED');
    void a;
  });

  it('maps recorded chain + contract pairs back to the right registry', () => {
    expect(targetOfRecord(31337, TEST_CHAIN.registryAddress)).toBe('PRODUCTION');
    expect(targetOfRecord(31337, TEST_CHAIN.sandboxRegistryAddress.toUpperCase())).toBe('SANDBOX');
    expect(targetOfRecord(97, TEST_CHAIN.registryAddress)).toBeNull();
    expect(targetOfRecord(null, null)).toBeNull();
  });
});

describe('sandbox wallet issuance, bulk chunks and revocation', () => {
  it('authorises, issues and revokes on the sandbox registry only, with the sandbox co-signer', async () => {
    const { a, wallet, inst } = await registerDemo('WALLET');
    // Authorised on the sandbox registry, unknown to production
    expect((await sandboxReader.walletAuthorization(wallet!.address)).permissions).toBeGreaterThan(
      0,
    );
    expect((await prodReader.walletAuthorization(wallet!.address)).permissions).toBe(0);

    const { cert, job } = await issue(a);
    const prep = await prepare(a, job.id, wallet!);
    expect(prep.status, prep.text).toBe(200);
    expect(prep.body.to.toLowerCase()).toBe(sandboxReader.registryAddress);

    // The same calldata is useless on the production registry (no authorisation, wrong signer)
    await expect(
      wallet!.sendTransaction({
        to: prodReader.registryAddress,
        data: prep.body.data,
        gasLimit: 500_000n,
      }),
    ).rejects.toThrow();

    const done = await submit(a, job.id, await sendTx(wallet!, prep.body));
    expect(done.body.status).toBe('CONFIRMED');
    const stored = await prisma.certificate.findUniqueOrThrow({ where: { id: cert.id } });
    expect(stored).toMatchObject({
      status: 'ISSUED',
      chainId: TEST_CHAIN.chainId,
      contractAddress: TEST_CHAIN.sandboxRegistryAddress.toLowerCase(),
    });
    const id = certIdHash(cert.code);
    expect((await sandboxReader.getCertificate(id)).issuedAt).toBeGreaterThan(0n);
    expect((await prodReader.getCertificate(id)).issuedAt).toBe(0n);

    // Revocation goes to the registry that holds the record
    const rev = await a
      .post(`/api/certificates/${cert.id}/revoke`)
      .send({ reason: 'Issued in error' });
    expect(rev.status, rev.text).toBe(200);
    const revJob = await prisma.blockchainJob.findFirstOrThrow({
      where: { certificateIds: { has: cert.id }, type: 'REVOKE' },
    });
    const revPrep = await prepare(a, revJob.id, wallet!);
    expect(revPrep.body.to.toLowerCase()).toBe(sandboxReader.registryAddress);
    expect((await submit(a, revJob.id, await sendTx(wallet!, revPrep.body))).body.status).toBe(
      'CONFIRMED',
    );
    expect((await sandboxReader.getCertificate(id)).revokedAt).toBeGreaterThan(0n);

    // Public verification names the registry that holds the record (for the browser verifier)
    const pub = await agent(app).get(`/api/public/verify/certificates/${cert.code}`);
    expect(pub.body.certificate).toMatchObject({
      demo: true,
      registry: { chainId: TEST_CHAIN.chainId, address: sandboxReader.registryAddress },
    });
    void inst;
  });

  it('refuses to revoke a record on a registry other than the one it is recorded on', async () => {
    const { a, wallet } = await registerDemo('WALLET');
    const { cert, job } = await issue(a);
    const prep = await prepare(a, job.id, wallet!);
    await submit(a, job.id, await sendTx(wallet!, prep.body));
    // Corrupt-by-design: the record claims the production contract
    await prisma.certificate.update({
      where: { id: cert.id },
      data: { contractAddress: TEST_CHAIN.registryAddress.toLowerCase() },
    });
    await a.post(`/api/certificates/${cert.id}/revoke`).send({ reason: 'Issued in error' });
    const revJob = await prisma.blockchainJob.findFirstOrThrow({
      where: { certificateIds: { has: cert.id }, type: 'REVOKE' },
    });
    const res = await prepare(a, revJob.id, wallet!);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('REGISTRY_MISMATCH');
  });

  it('signs bulk chunks for the sandbox institution on the sandbox registry', async () => {
    const { a, wallet, inst } = await registerDemo('WALLET');
    const csv = [
      'recipient_name,recipient_email,title,issue_date',
      ...[1, 2, 3, 4].map((i) => `Person ${i},p${i}@example.com,Course ${i},${isoDate(-1)}`),
    ].join('\n');
    const up = await a.post('/api/batches/validate').attach('file', Buffer.from(csv), 'b.csv');
    expect((await a.post(`/api/batches/${up.body.batch.id}/confirm`).send({})).status).toBe(202);
    while ((await generatePendingDocuments(2)) > 0);
    const chunks = await prisma.blockchainJob.findMany({
      where: { institutionId: inst.id, type: 'ISSUE_BATCH' },
      orderBy: { createdAt: 'asc' },
    });
    expect(chunks).toHaveLength(2);
    for (const c of chunks) {
      const prep = await prepare(a, c.id, wallet!);
      expect(prep.body.to.toLowerCase()).toBe(sandboxReader.registryAddress);
      expect((await submit(a, c.id, await sendTx(wallet!, prep.body))).body.status).toBe(
        'CONFIRMED',
      );
    }
    const certs = await prisma.certificate.findMany({ where: { batchId: up.body.batch.id } });
    expect(certs.every((c) => c.status === 'ISSUED')).toBe(true);
    for (const c of certs) {
      expect(c.contractAddress).toBe(sandboxReader.registryAddress);
      expect((await prodReader.getCertificate(certIdHash(c.code))).issuedAt).toBe(0n);
    }
    const detail = await a.get(`/api/batches/${up.body.batch.id}`);
    expect(
      detail.body.signing.chunks.every((c: { explorerUrl: unknown }) => c.explorerUrl === null),
    ).toBe(
      true, // local chain has no public explorer; the field is still derived from the right chain
    );
  });
});

describe('sandbox authorisation that was mined but not recorded', () => {
  it('is finished from the chain through the normal verifier, without sending anything', async () => {
    // The automatic step fails to record (as with a lagging RPC node): the request stays pending
    cfg.DEMO_AUTO_AUTHORIZE_WALLETS = false;
    const a = agent(app);
    const email = `heal${++counter}@sandbox.test`;
    const res = await a.post('/api/auth/register').send({
      institution: { name: `Heal College ${counter}`, contactEmail: `office-${email}` },
      admin: { name: 'Hana Heal', email, password: PASSWORD },
    });
    expect(res.status, res.text).toBe(201);
    const wallet = await funded();
    const link = await prisma.userWallet.create({
      data: { userId: res.body.user.id, address: wallet.address.toLowerCase() },
    });
    const req = await a.post('/api/institution/wallet-permissions').send({ walletId: link.id });
    expect(req.body.status).toBe('PENDING_GRANT');

    // The sandbox manager's transaction is mined on the chain...
    const sandboxManager = new Wallet(TEST_CHAIN.sandboxManagerKey, provider);
    const prep = await platform.post(`/api/admin/wallet-permissions/${req.body.id}/prepare`);
    expect(prep.body.to.toLowerCase()).toBe(sandboxReader.registryAddress);
    await sendTx(sandboxManager, prep.body);
    const nonce = await provider.getTransactionCount(sandboxManager.address);

    // ...but the mirror has not recorded it. Reading the state finishes it, and sends nothing.
    cfg.DEMO_AUTO_AUTHORIZE_WALLETS = true;
    const state = await a.get('/api/institution/wallet-permissions');
    expect(state.status, state.text).toBe(200);
    expect(state.body.permissions.map((p: { status: string }) => p.status)).toEqual(['ACTIVE']);
    expect(await provider.getTransactionCount(sandboxManager.address)).toBe(nonce);
    const row = await prisma.walletPermission.findUniqueOrThrow({ where: { id: req.body.id } });
    expect(row.status).toBe('ACTIVE');
    expect(row.txHash).toMatch(/^0x[0-9a-f]{64}$/);
  });

  it('does not heal when the chain does not show the authorisation (and still sends nothing)', async () => {
    cfg.DEMO_AUTO_AUTHORIZE_WALLETS = false;
    const a = agent(app);
    const email = `nochain${++counter}@sandbox.test`;
    const res = await a.post('/api/auth/register').send({
      institution: { name: `Nochain College ${counter}`, contactEmail: `office-${email}` },
      admin: { name: 'Nora None', email, password: PASSWORD },
    });
    const wallet = await funded();
    const link = await prisma.userWallet.create({
      data: { userId: res.body.user.id, address: wallet.address.toLowerCase() },
    });
    await a.post('/api/institution/wallet-permissions').send({ walletId: link.id });
    cfg.DEMO_AUTO_AUTHORIZE_WALLETS = true;
    const manager = new Wallet(TEST_CHAIN.sandboxManagerKey, provider);
    const nonce = await provider.getTransactionCount(manager.address);
    const state = await a.get('/api/institution/wallet-permissions');
    expect(state.body.permissions.map((p: { status: string }) => p.status)).toEqual([
      'PENDING_GRANT',
    ]);
    expect(await provider.getTransactionCount(manager.address)).toBe(nonce);
  });
});

describe('cross-registry protection', () => {
  it('rejects a transaction sent to the other registry, in both directions', async () => {
    const prodWallet = await productionWalletSetup();
    const prodIssue = await issue(adminA);
    const sandbox = await registerDemo('WALLET');
    const sbIssue = await issue(sandbox.a);

    const prodPrep = await prepare(adminA, prodIssue.job.id, prodWallet);
    expect(prodPrep.body.to.toLowerCase()).toBe(prodReader.registryAddress);
    const sbPrep = await prepare(sandbox.a, sbIssue.job.id, sandbox.wallet!);
    const sbHash = await sendTx(sandbox.wallet!, sbPrep.body);

    // The sandbox institution's confirmed transaction cannot confirm a production request...
    const wrong = await submit(adminA, prodIssue.job.id, sbHash);
    expect(wrong.body.status).toBe('AWAITING_SIGNATURE');
    expect(wrong.body.lastError).toMatch(
      /not sent to the CertiChain registry|does not match|not authorised/,
    );
    expect(
      (await prisma.certificate.findUniqueOrThrow({ where: { id: prodIssue.cert.id } })).status,
    ).toBe('PENDING');
    // ...and each request confirms on its own registry
    expect((await submit(sandbox.a, sbIssue.job.id, sbHash)).body.status).toBe('CONFIRMED');
    const prodHash = await sendTx(prodWallet, prodPrep.body);
    expect((await submit(adminA, prodIssue.job.id, prodHash)).body.status).toBe('CONFIRMED');
    // Another tenant cannot touch the sandbox institution's request
    const issuerB = await loginAs(app, t.issuerB.email);
    expect((await prepare(issuerB, sbIssue.job.id, prodWallet)).status).toBe(404);
  });

  it('never auto-authorises production institutions, and the sandbox manager cannot act on production', async () => {
    const wallet = await funded();
    const row = await prisma.userWallet.create({
      data: { userId: t.adminA.id, address: wallet.address.toLowerCase() },
    });
    const req = await adminA.post('/api/institution/wallet-permissions').send({ walletId: row.id });
    expect(req.body.status).toBe('PENDING_GRANT');
    // The sandbox manager key holds no role on the production registry
    expect(await prodReader.holdsAnyRole(TEST_CHAIN.sandboxManagerAddress)).toBe(false);
    expect(await sandboxReader.holdsAnyRole(TEST_CHAIN.issuerManagerAddress)).toBe(false);
  });

  it('anchors server-signed sandbox work with the sandbox relayer only, and fails closed without it', async () => {
    const { a } = await registerDemo('CUSTODIAL');
    const prodAlpha = await issue(adminA); // production institution, server-signed
    const sb = await issue(a);
    const sandboxClient = createChainClient({
      ...chainClient().config,
      registryAddress: TEST_CHAIN.sandboxRegistryAddress,
      issuerPrivateKey: TEST_CHAIN.sandboxIssuerKey,
      pollingIntervalMs: 50,
    });

    // Without a sandbox client the sandbox job is refused, never sent to production
    expect(await processNextBlockchainJob(chainClient(), null)).toBe(true);
    expect(await processNextBlockchainJob(chainClient(), null)).toBe(true);
    const failed = await prisma.blockchainJob.findFirstOrThrow({
      where: { certificateIds: { has: sb.cert.id } },
    });
    expect(failed.status).toBe('FAILED');
    expect((await prodReader.getCertificate(certIdHash(sb.cert.code))).issuedAt).toBe(0n);

    // With the sandbox client it is anchored on the sandbox registry, not on production
    await prisma.blockchainJob.update({
      where: { id: failed.id },
      data: { status: 'QUEUED', attempts: 0, lastError: null, runAfter: new Date() },
    });
    await prisma.certificate.update({ where: { id: sb.cert.id }, data: { status: 'PENDING' } });
    while (await processNextBlockchainJob(chainClient(), sandboxClient));
    const stored = await prisma.certificate.findUniqueOrThrow({ where: { id: sb.cert.id } });
    expect(stored.status).toBe('ISSUED');
    expect(stored.contractAddress).toBe(sandboxReader.registryAddress);
    expect((await sandboxReader.getCertificate(certIdHash(sb.cert.code))).issuedAt).toBeGreaterThan(
      0n,
    );
    expect((await prodReader.getCertificate(certIdHash(sb.cert.code))).issuedAt).toBe(0n);
    // The production institution's certificate used the production relayer and registry
    const alpha = await prisma.certificate.findUniqueOrThrow({ where: { id: prodAlpha.cert.id } });
    expect(alpha.contractAddress).toBe(prodReader.registryAddress);
  });
});

describe('key isolation and configuration safety', () => {
  it('finds no violations when the two registries are separate with separate keys', async () => {
    expect(
      await findIsolationViolations(prodReader, sandboxReader, { enforceRoles: true }),
    ).toEqual([]);
  });

  it('detects shared keys, the same contract, and an RPC that reports another chain', async () => {
    cfg.DEMO_AUTHORIZER_PRIVATE_KEY = TEST_CHAIN.issuerManagerKey; // production manager reused
    const shared = await findIsolationViolations(prodReader, sandboxReader, { enforceRoles: true });
    expect(shared.join()).toMatch(
      /DEMO_AUTHORIZER_PRIVATE_KEY holds a role on the production registry/,
    );
    expect(shared.join()).not.toContain(TEST_CHAIN.issuerManagerKey);
    cfg.DEMO_AUTHORIZER_PRIVATE_KEY = TEST_CHAIN.sandboxManagerKey;

    cfg.ISSUER_PRIVATE_KEY = TEST_CHAIN.sandboxIssuerKey; // sandbox relayer reused as production relayer
    expect(
      (await findIsolationViolations(prodReader, sandboxReader, { enforceRoles: true })).join(),
    ).toMatch(/ISSUER_PRIVATE_KEY holds a role on the sandbox registry/);
    cfg.ISSUER_PRIVATE_KEY = TEST_CHAIN.issuerKey;

    expect((await findIsolationViolations(prodReader, prodReader)).join()).toMatch(/same contract/);
    const lying = createRegistryReader({
      rpcUrl: TEST_CHAIN.rpcUrl,
      chainId: 97,
      registryAddress: TEST_CHAIN.sandboxRegistryAddress,
      confirmations: 1,
      deployBlock: 0,
    });
    expect((await findIsolationViolations(prodReader, lying)).join()).toMatch(/reports chain/);
    const empty = createRegistryReader({
      rpcUrl: TEST_CHAIN.rpcUrl,
      chainId: TEST_CHAIN.chainId,
      registryAddress: `0x${'1'.repeat(40)}`,
      confirmations: 1,
      deployBlock: 0,
    });
    expect((await findIsolationViolations(prodReader, empty)).join()).toMatch(/No contract/);
  });

  it('disables the sandbox (503, no fallback) when the isolation check fails on a real network', async () => {
    cfg.SANDBOX_CHAIN_ID = 97; // the RPC is the local chain, so it reports 31337
    resetIsolationCache();
    await expect(getRegistryContext('SANDBOX')).rejects.toMatchObject({
      status: 503,
      code: 'SANDBOX_REGISTRY_UNSAFE',
    });
  });
});

describe('a main RPC that refuses eth_getLogs (the official BNB testnet nodes)', () => {
  /** Forwards every call to the local node except eth_getLogs, which fails like "limit exceeded". */
  async function refusingProxy() {
    const { createServer } = await import('node:http');
    const server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', async () => {
        const body = Buffer.concat(chunks).toString();
        type Call = { id: number; method: string };
        const calls = JSON.parse(body) as Call | Call[];
        const first = Array.isArray(calls) ? calls[0]! : calls;
        res.setHeader('content-type', 'application/json');
        if (first.method === 'eth_getLogs') {
          const err = { code: -32005, message: 'limit exceeded' };
          res.end(
            JSON.stringify(
              Array.isArray(calls)
                ? calls.map((c) => ({ jsonrpc: '2.0', id: c.id, error: err }))
                : { jsonrpc: '2.0', id: calls.id, error: err },
            ),
          );
          return;
        }
        const upstream = await fetch(TEST_CHAIN.rpcUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body,
        });
        res.end(await upstream.text());
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const { port } = server.address() as { port: number };
    return { url: `http://127.0.0.1:${port}`, close: () => server.close() };
  }

  it('finds the authorisation transaction through the separate log RPC', async () => {
    const proxy = await refusingProxy();
    try {
      const wallet = await funded();
      const sandboxManager = new Wallet(TEST_CHAIN.sandboxManagerKey, provider);
      const issuerId = certIdHash(`log-issuer-${++counter}`);
      const reader = (logsRpcUrl?: string) =>
        createRegistryReader({
          rpcUrl: proxy.url,
          chainId: TEST_CHAIN.chainId,
          registryAddress: TEST_CHAIN.sandboxRegistryAddress,
          confirmations: 1,
          deployBlock: 0,
          logsRpcUrl,
        });
      await sendTx(sandboxManager, {
        to: TEST_CHAIN.sandboxRegistryAddress,
        data: sandboxReader.iface.encodeFunctionData('authorizeWallet', [
          wallet.address,
          issuerId,
          3,
        ]),
      });
      // Without a log RPC the main node's refusal surfaces (the old behaviour: row stays pending)
      await expect(reader().findAuthorizationTransaction(wallet.address)).rejects.toThrow();
      const found = await reader(TEST_CHAIN.rpcUrl).findAuthorizationTransaction(wallet.address);
      expect(found?.txHash).toMatch(/^0x[0-9a-f]{64}$/);
    } finally {
      proxy.close();
    }
  }, 30_000);
});
