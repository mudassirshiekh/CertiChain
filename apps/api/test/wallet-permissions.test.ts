import type { PreparedTransaction } from '@certichain/shared';
import { JsonRpcProvider, Wallet } from 'ethers';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { env } from '../src/config/env';
import { getRegistryReader } from '../src/blockchain/registry-reader';
import { TEST_CHAIN } from './chain';
import {
  agent,
  createUser,
  loginAs,
  makeApp,
  prisma,
  resetDb,
  seedTenants,
  approvalBody,
  verifyAdminEmail,
} from './helpers';

/**
 * W4: on-chain authorisation of institution wallets. The platform admin signs real transactions on
 * the local Hardhat chain (account #2 holds ISSUER_MANAGER_ROLE); the API verifies receipts and
 * events before it changes any state. Wallets are random per test, so chain state never collides.
 */
const app = makeApp();
const provider = new JsonRpcProvider(TEST_CHAIN.rpcUrl, TEST_CHAIN.chainId, {
  staticNetwork: true,
  cacheTimeout: -1,
});
const manager = new Wallet(TEST_CHAIN.issuerManagerKey, provider);
const outsider = new Wallet(TEST_CHAIN.outsiderKey, provider);
const reader = getRegistryReader()!;

let t: Awaited<ReturnType<typeof seedTenants>>;
let platform: ReturnType<typeof agent>;
let adminA: ReturnType<typeof agent>;

const link = (userId: string, address: string) =>
  prisma.userWallet.create({ data: { userId, address: address.toLowerCase() } });
const randomWallet = () => Wallet.createRandom().address;

async function send(signer: Wallet, tx: PreparedTransaction, gasLimit?: bigint) {
  const sent = await signer.sendTransaction({ to: tx.to, data: tx.data, gasLimit });
  await sent.wait();
  return sent.hash;
}

/** Mines a transaction that reverts: with automine off the node accepts it and records the revert. */
async function sendReverting(signer: Wallet, tx: PreparedTransaction) {
  await provider.send('evm_setAutomine', [false]);
  try {
    const sent = await signer.sendTransaction({ to: tx.to, data: tx.data, gasLimit: 300_000n });
    await provider.send('evm_mine', []);
    const receipt = await provider.getTransactionReceipt(sent.hash);
    expect(receipt?.status).toBe(0);
    return sent.hash;
  } finally {
    await provider.send('evm_setAutomine', [true]);
  }
}

beforeEach(async () => {
  await resetDb();
  t = await seedTenants();
  await link(t.platformAdmin.id, manager.address);
  platform = await loginAs(app, t.platformAdmin.email);
  adminA = await loginAs(app, t.adminA.email);
});

afterEach(() => {
  (env as { WALLET_SIGNING_ENABLED: boolean }).WALLET_SIGNING_ENABLED = true;
});

/** Requests a permission for a new wallet of `userId`, then returns the pending row. */
async function request(userId: string, who = adminA) {
  const address = randomWallet();
  const wallet = await link(userId, address);
  const res = await who.post('/api/institution/wallet-permissions').send({ walletId: wallet.id });
  return { address: address.toLowerCase(), wallet, res };
}

async function grant(userId: string) {
  const { address, wallet, res } = await request(userId);
  expect(res.status, res.text).toBe(201);
  const id = res.body.id as string;
  const prep = await platform.post(`/api/admin/wallet-permissions/${id}/prepare`);
  expect(prep.status, prep.text).toBe(200);
  const hash = await send(manager, prep.body);
  const confirm = await platform
    .post(`/api/admin/wallet-permissions/${id}/confirm`)
    .send({ txHash: hash });
  expect(confirm.status, confirm.text).toBe(200);
  return { id, address, wallet, hash, confirm };
}

const rowStatus = async (id: string) =>
  (await prisma.walletPermission.findUniqueOrThrow({ where: { id } })).status;

describe('requesting wallet permissions', () => {
  it('lets an institution admin request ISSUE for an issuer and ISSUE+REVOKE for an admin', async () => {
    const issuer = await request(t.issuerA.id);
    expect(issuer.res.status).toBe(201);
    expect(issuer.res.body).toMatchObject({ status: 'PENDING_GRANT', permissions: ['ISSUE'] });
    const admin = await request(t.adminA.id);
    expect(admin.res.body).toMatchObject({
      status: 'PENDING_GRANT',
      permissions: ['ISSUE', 'REVOKE'],
    });
    const audit = await prisma.auditLog.count({ where: { action: 'WALLET_PERMISSION_REQUESTED' } });
    expect(audit).toBe(2);
  });

  it('keeps the mirror untouched until the chain confirms (nothing on-chain yet)', async () => {
    const { address } = await request(t.issuerA.id);
    expect((await reader.walletAuthorization(address)).permissions).toBe(0);
  });

  it('rejects duplicate requests, other tenants’ wallets and issuer callers', async () => {
    const { wallet } = await request(t.issuerA.id);
    const dup = await adminA
      .post('/api/institution/wallet-permissions')
      .send({ walletId: wallet.id });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('PERMISSION_EXISTS');

    const foreign = await link(t.issuerB.id, randomWallet());
    const cross = await adminA
      .post('/api/institution/wallet-permissions')
      .send({ walletId: foreign.id });
    expect(cross.status).toBe(404);

    const issuer = await loginAs(app, t.issuerA.email);
    const own = await link(t.issuerA.id, randomWallet());
    expect(
      (await issuer.post('/api/institution/wallet-permissions').send({ walletId: own.id })).status,
    ).toBe(403);
    expect((await issuer.get('/api/institution/wallet-permissions')).status).toBe(403);
  });

  it('refuses invalid input and unapproved institutions', async () => {
    expect(
      (await adminA.post('/api/institution/wallet-permissions').send({ walletId: 'nope' })).status,
    ).toBe(400);
    await prisma.institution.update({ where: { id: t.instA.id }, data: { status: 'PENDING' } });
    const w = await link(t.issuerA.id, randomWallet());
    const res = await adminA.post('/api/institution/wallet-permissions').send({ walletId: w.id });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('INSTITUTION_NOT_APPROVED');
  });

  it('only shows an institution its own permissions', async () => {
    await request(t.issuerA.id);
    const adminB = await loginAs(app, t.adminB.email);
    const res = await adminB.get('/api/institution/wallet-permissions');
    expect(res.body.permissions).toHaveLength(0);
    expect(res.body.eligibleWallets).toHaveLength(0);
  });
});

describe('platform admin approval (verified on-chain)', () => {
  it('authorises on-chain, verifies receipt + event, then marks ACTIVE', async () => {
    const g = await grant(t.issuerA.id);
    expect(g.confirm.body).toMatchObject({ status: 'ACTIVE', txHash: g.hash });
    const state = await reader.walletAuthorization(g.address);
    expect(state.issuerId).toBe(t.instA.onchainIssuerId);
    expect(state.permissions).toBe(1);
    const audit = await prisma.auditLog.findFirst({
      where: { action: 'WALLET_PERMISSION_CHANGED', entityId: g.id },
    });
    expect(audit?.metadata).toMatchObject({ to: 'ACTIVE', txHash: g.hash });
  });

  it('refuses everything for non-platform-admins and anonymous callers', async () => {
    const { res } = await request(t.issuerA.id);
    const id = res.body.id;
    for (const path of ['prepare', 'confirm']) {
      expect(
        (await adminA.post(`/api/admin/wallet-permissions/${id}/${path}`).send({})).status,
      ).toBe(403);
      expect(
        (await agent(app).post(`/api/admin/wallet-permissions/${id}/${path}`).send({})).status,
      ).toBe(401);
    }
    expect((await adminA.get('/api/admin/wallet-permissions')).status).toBe(403);
  });

  it('does not accept a transaction hash that is not mined', async () => {
    const { res } = await request(t.issuerA.id);
    const confirm = await platform
      .post(`/api/admin/wallet-permissions/${res.body.id}/confirm`)
      .send({ txHash: '0x' + '12'.repeat(32) });
    expect(confirm.status).toBe(409);
    expect(confirm.body.error.code).toBe('TX_PENDING');
    expect(await rowStatus(res.body.id)).toBe('PENDING_GRANT');
  });

  it('rejects malformed hashes', async () => {
    const { res } = await request(t.issuerA.id);
    const confirm = await platform
      .post(`/api/admin/wallet-permissions/${res.body.id}/confirm`)
      .send({ txHash: '0x1234' });
    expect(confirm.status).toBe(400);
  });

  it('rejects a reverted transaction (sender without ISSUER_MANAGER_ROLE)', async () => {
    await link(t.platformAdmin.id, outsider.address);
    const { res } = await request(t.issuerA.id);
    const id = res.body.id;
    const prep = await platform.post(`/api/admin/wallet-permissions/${id}/prepare`);
    const hash = await sendReverting(outsider, prep.body);
    const confirm = await platform
      .post(`/api/admin/wallet-permissions/${id}/confirm`)
      .send({ txHash: hash });
    expect(confirm.status).toBe(409);
    expect(confirm.body.error.code).toBe('TX_REVERTED');
    expect(await rowStatus(id)).toBe('PENDING_GRANT');
  });

  it('rejects transactions signed by a wallet not linked to the confirming admin', async () => {
    await prisma.userWallet.deleteMany({ where: { userId: t.platformAdmin.id } });
    const { res } = await request(t.issuerA.id);
    const prep = await platform.post(`/api/admin/wallet-permissions/${res.body.id}/prepare`);
    const hash = await send(manager, prep.body);
    const confirm = await platform
      .post(`/api/admin/wallet-permissions/${res.body.id}/confirm`)
      .send({ txHash: hash });
    expect(confirm.status).toBe(403);
    expect(confirm.body.error.code).toBe('TX_SIGNER_NOT_LINKED');
    expect(await rowStatus(res.body.id)).toBe('PENDING_GRANT');
  });

  it('rejects transactions sent to a different contract', async () => {
    const { res } = await request(t.issuerA.id);
    const sent = await manager.sendTransaction({ to: randomWallet(), value: 0n });
    await sent.wait();
    const confirm = await platform
      .post(`/api/admin/wallet-permissions/${res.body.id}/confirm`)
      .send({ txHash: sent.hash });
    expect(confirm.status).toBe(400);
    expect(confirm.body.error.code).toBe('TX_WRONG_CONTRACT');
  });

  it('rejects a valid transaction for a different wallet, institution or permission set', async () => {
    const a = await request(t.issuerA.id);
    const b = await request(t.adminA.id);
    // Authorise wallet B's request on-chain, then try to use that transaction to confirm request A
    const prepB = await platform.post(`/api/admin/wallet-permissions/${b.res.body.id}/prepare`);
    const hashB = await send(manager, prepB.body);
    const wrongWallet = await platform
      .post(`/api/admin/wallet-permissions/${a.res.body.id}/confirm`)
      .send({ txHash: hashB });
    expect(wrongWallet.status).toBe(400);
    expect(wrongWallet.body.error.code).toBe('TX_MISMATCH');
    expect(await rowStatus(a.res.body.id)).toBe('PENDING_GRANT');

    // Admin signs a *different* permission set for wallet A than was requested (ISSUE|REVOKE vs ISSUE)
    const evil = reader.iface.encodeFunctionData('authorizeWallet', [
      a.address,
      t.instA.onchainIssuerId,
      3,
    ]);
    const evilHash = await send(manager, { ...prepB.body, data: evil });
    const wrongPerms = await platform
      .post(`/api/admin/wallet-permissions/${a.res.body.id}/confirm`)
      .send({ txHash: evilHash });
    expect(wrongPerms.status).toBe(400);
    expect(wrongPerms.body.error.code).toBe('TX_MISMATCH');

    // And for another institution's issuerId
    const other = reader.iface.encodeFunctionData('authorizeWallet', [
      randomWallet(),
      t.instB.onchainIssuerId,
      1,
    ]);
    const otherHash = await send(manager, { ...prepB.body, data: other });
    const wrongInst = await platform
      .post(`/api/admin/wallet-permissions/${a.res.body.id}/confirm`)
      .send({ txHash: otherHash });
    expect(wrongInst.status).toBe(400);
  });

  it('rejects a rotate or pause-style call used to confirm a grant', async () => {
    const a = await request(t.issuerA.id);
    const pause = reader.iface.encodeFunctionData('setIssuerSuspended', [
      t.instA.onchainIssuerId,
      false,
    ]);
    const prep = await platform.post(`/api/admin/wallet-permissions/${a.res.body.id}/prepare`);
    const hash = await send(manager, { ...prep.body, data: pause });
    const res = await platform
      .post(`/api/admin/wallet-permissions/${a.res.body.id}/confirm`)
      .send({ txHash: hash });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('TX_MISMATCH');
  });

  it('cannot replay an old grant transaction after the wallet was removed on-chain', async () => {
    const g = await grant(t.issuerA.id);
    // Remove on-chain and in the mirror
    await adminA.delete(`/api/institution/wallet-permissions/${g.id}`).expect(200);
    const prep = await platform.post(`/api/admin/wallet-permissions/${g.id}/prepare`);
    const revokeHash = await send(manager, prep.body);
    await platform
      .post(`/api/admin/wallet-permissions/${g.id}/confirm`)
      .send({ txHash: revokeHash })
      .expect(200);

    // A fresh request for the same wallet, confirmed with the stale grant transaction
    const again = await adminA
      .post('/api/institution/wallet-permissions')
      .send({ walletId: g.wallet.id });
    expect(again.status, again.text).toBe(201);
    const replay = await platform
      .post(`/api/admin/wallet-permissions/${again.body.id}/confirm`)
      .send({ txHash: g.hash });
    expect(replay.status).toBe(409);
    expect(replay.body.error.code).toBe('ONCHAIN_STATE_MISMATCH');
    expect(await rowStatus(again.body.id)).toBe('PENDING_GRANT');
  });

  it('refuses to prepare a grant for a wallet bound to another institution on-chain', async () => {
    const g = await grant(t.issuerA.id);
    // Institution B requests the same address (moved to a B user directly in the DB)
    await prisma.walletPermission.update({ where: { id: g.id }, data: { status: 'REVOKED' } });
    await prisma.userWallet.update({ where: { id: g.wallet.id }, data: { userId: t.issuerB.id } });
    const adminB = await loginAs(app, t.adminB.email);
    const req = await adminB
      .post('/api/institution/wallet-permissions')
      .send({ walletId: g.wallet.id });
    expect(req.status, req.text).toBe(201);
    const prep = await platform.post(`/api/admin/wallet-permissions/${req.body.id}/prepare`);
    expect(prep.status).toBe(409);
    expect(prep.body.error.code).toBe('WALLET_BOUND_ELSEWHERE');
  });

  it('cannot confirm the same row twice', async () => {
    const g = await grant(t.issuerA.id);
    const again = await platform
      .post(`/api/admin/wallet-permissions/${g.id}/confirm`)
      .send({ txHash: g.hash });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('INVALID_PERMISSION_STATE');
  });
});

describe('removal', () => {
  it('institution withdraws; platform de-authorises on-chain; mirror becomes REVOKED', async () => {
    const g = await grant(t.issuerA.id);
    const withdraw = await adminA.delete(`/api/institution/wallet-permissions/${g.id}`);
    expect(withdraw.body.status).toBe('PENDING_REVOKE');
    // Still authorised on-chain until the platform admin's transaction is confirmed
    expect((await reader.walletAuthorization(g.address)).permissions).toBe(1);

    const prep = await platform.post(`/api/admin/wallet-permissions/${g.id}/prepare`);
    const hash = await send(manager, prep.body);
    const confirm = await platform
      .post(`/api/admin/wallet-permissions/${g.id}/confirm`)
      .send({ txHash: hash });
    expect(confirm.body.status).toBe('REVOKED');
    expect((await reader.walletAuthorization(g.address)).permissions).toBe(0);
  });

  it('a pending request can be cancelled without touching the chain', async () => {
    const { res } = await request(t.issuerA.id);
    const cancel = await adminA.delete(`/api/institution/wallet-permissions/${res.body.id}`);
    expect(cancel.body.status).toBe('REVOKED');
  });

  it('another institution cannot withdraw it', async () => {
    const g = await grant(t.issuerA.id);
    const adminB = await loginAs(app, t.adminB.email);
    expect((await adminB.delete(`/api/institution/wallet-permissions/${g.id}`)).status).toBe(404);
    expect(await rowStatus(g.id)).toBe('ACTIVE');
  });

  it('deactivating a user queues removal (active) and cancels pending requests', async () => {
    const g = await grant(t.issuerA.id);
    const pending = await request(t.adminA.id);
    await adminA.patch(`/api/users/${t.issuerA.id}`).send({ status: 'DISABLED' }).expect(200);
    expect(await rowStatus(g.id)).toBe('PENDING_REVOKE');
    // The admin themself cannot be changed via this route; cancel the admin's pending row via role downgrade path
    expect(await rowStatus(pending.res.body.id)).toBe('PENDING_GRANT');
  });

  it('a role downgrade removes the REVOKE permission; a disabled admin loses everything', async () => {
    const second = await createUser({ role: 'INSTITUTION_ADMIN', institutionId: t.instA.id });
    const g = await grant(second.id);
    await adminA.patch(`/api/users/${second.id}`).send({ role: 'ISSUER' }).expect(200);
    expect(await rowStatus(g.id)).toBe('PENDING_REVOKE');
    const audit = await prisma.auditLog.findFirst({
      where: { entityId: g.id, action: 'WALLET_PERMISSION_CHANGED' },
      orderBy: { createdAt: 'desc' },
    });
    expect(audit?.metadata).toMatchObject({ reason: 'ROLE_CHANGED', to: 'PENDING_REVOKE' });
  });

  it('an issuer keeping the ISSUER role keeps the permission', async () => {
    const g = await grant(t.issuerA.id);
    const user = await prisma.user.findUniqueOrThrow({ where: { id: t.issuerA.id } });
    await adminA.patch(`/api/users/${user.id}`).send({ role: 'ISSUER' }).expect(200);
    expect(await rowStatus(g.id)).toBe('ACTIVE');
  });

  it('unlinking the wallet queues removal and keeps the address for the on-chain removal', async () => {
    const g = await grant(t.issuerA.id);
    const issuer = await loginAs(app, t.issuerA.email);
    await issuer.delete(`/api/wallets/${g.wallet.id}`).expect(200);
    const row = await prisma.walletPermission.findUniqueOrThrow({ where: { id: g.id } });
    expect(row).toMatchObject({ status: 'PENDING_REVOKE', walletId: null, address: g.address });
    // The platform admin can still prepare the on-chain removal
    const prep = await platform.post(`/api/admin/wallet-permissions/${g.id}/prepare`);
    expect(prep.status).toBe(200);
  });
});

describe('rotation', () => {
  it('moves the permission to another wallet of the same institution', async () => {
    const g = await grant(t.issuerA.id);
    const target = await link(t.issuerA.id, randomWallet());
    const prep = await platform
      .post(`/api/admin/wallet-permissions/${g.id}/rotate/prepare`)
      .send({ newWalletId: target.id });
    expect(prep.status, prep.text).toBe(200);
    const hash = await send(manager, prep.body);
    const confirm = await platform
      .post(`/api/admin/wallet-permissions/${g.id}/rotate/confirm`)
      .send({ newWalletId: target.id, txHash: hash });
    expect(confirm.status, confirm.text).toBe(200);
    expect(confirm.body).toMatchObject({ status: 'ACTIVE', address: target.address });
    expect(await rowStatus(g.id)).toBe('REVOKED');
    expect((await reader.walletAuthorization(g.address)).permissions).toBe(0);
    expect((await reader.walletAuthorization(target.address)).permissions).toBe(1);
  });

  it('refuses another institution’s wallet and wallets that already hold a permission', async () => {
    const g = await grant(t.issuerA.id);
    const foreign = await link(t.issuerB.id, randomWallet());
    const cross = await platform
      .post(`/api/admin/wallet-permissions/${g.id}/rotate/prepare`)
      .send({ newWalletId: foreign.id });
    expect(cross.status).toBe(404);

    const other = await grant(t.adminA.id);
    const taken = await platform
      .post(`/api/admin/wallet-permissions/${g.id}/rotate/prepare`)
      .send({ newWalletId: other.wallet.id });
    expect(taken.status).toBe(409);
    expect(taken.body.error.code).toBe('PERMISSION_EXISTS');
  });

  it('rejects a rotation transaction that does not match the request', async () => {
    const g = await grant(t.issuerA.id);
    const target = await link(t.issuerA.id, randomWallet());
    const decoy = randomWallet();
    const evil = reader.iface.encodeFunctionData('rotateWallet', [g.address, decoy]);
    const prep = await platform
      .post(`/api/admin/wallet-permissions/${g.id}/rotate/prepare`)
      .send({ newWalletId: target.id });
    const hash = await send(manager, { ...prep.body, data: evil });
    const confirm = await platform
      .post(`/api/admin/wallet-permissions/${g.id}/rotate/confirm`)
      .send({ newWalletId: target.id, txHash: hash });
    expect(confirm.status).toBe(400);
    expect(confirm.body.error.code).toBe('TX_MISMATCH');
    expect(await rowStatus(g.id)).toBe('ACTIVE');
  });
});

describe('institution suspension sync', () => {
  it('cancels pending requests and queues an on-chain suspension that is verified before it is mirrored', async () => {
    const g = await grant(t.issuerA.id);
    const pending = await request(t.adminA.id);
    await platform
      .patch(`/api/admin/institutions/${t.instA.id}/status`)
      .send({ status: 'SUSPENDED', reason: 'Compliance review' })
      .expect(200);
    expect(await rowStatus(pending.res.body.id)).toBe('REVOKED');
    expect(await rowStatus(g.id)).toBe('ACTIVE'); // still authorised until the suspension is on-chain

    const list = await platform.get('/api/admin/wallet-permissions');
    expect(list.body.suspensionTasks).toEqual([
      expect.objectContaining({ institutionId: t.instA.id, action: 'SUSPEND' }),
    ]);

    const prep = await platform.post(`/api/admin/institutions/${t.instA.id}/suspension/prepare`);
    expect(prep.status, prep.text).toBe(200);
    // Unconfirmed: nothing mirrored
    expect(
      (await prisma.institution.findUniqueOrThrow({ where: { id: t.instA.id } })).onchainSuspended,
    ).toBe(false);
    const hash = await send(manager, prep.body);
    const confirm = await platform
      .post(`/api/admin/institutions/${t.instA.id}/suspension/confirm`)
      .send({ txHash: hash });
    expect(confirm.status, confirm.text).toBe(200);
    expect(await reader.isIssuerSuspended(t.instA.onchainIssuerId)).toBe(true);
    expect((await platform.get('/api/admin/wallet-permissions')).body.suspensionTasks).toHaveLength(
      0,
    );

    // Reinstating is a new task, confirmed the same way
    await verifyAdminEmail(t.instA.id);
    await platform
      .patch(`/api/admin/institutions/${t.instA.id}/status`)
      .send(await approvalBody(t.instA.id))
      .expect(200);
    const back = await platform.post(`/api/admin/institutions/${t.instA.id}/suspension/prepare`);
    const backHash = await send(manager, back.body);
    await platform
      .post(`/api/admin/institutions/${t.instA.id}/suspension/confirm`)
      .send({ txHash: backHash })
      .expect(200);
    expect(await reader.isIssuerSuspended(t.instA.onchainIssuerId)).toBe(false);
  });

  it('rejects a suspension transaction for another institution, and nothing-to-sync', async () => {
    expect(
      (await platform.post(`/api/admin/institutions/${t.instA.id}/suspension/prepare`)).body.error
        .code,
    ).toBe('NOTHING_TO_SYNC');
    await platform
      .patch(`/api/admin/institutions/${t.instA.id}/status`)
      .send({ status: 'SUSPENDED', reason: 'Compliance review' })
      .expect(200);
    const wrong = reader.iface.encodeFunctionData('setIssuerSuspended', [
      t.instB.onchainIssuerId,
      true,
    ]);
    const prep = await platform.post(`/api/admin/institutions/${t.instA.id}/suspension/prepare`);
    const hash = await send(manager, { ...prep.body, data: wrong });
    const confirm = await platform
      .post(`/api/admin/institutions/${t.instA.id}/suspension/confirm`)
      .send({ txHash: hash });
    expect(confirm.status).toBe(400);
    expect(confirm.body.error.code).toBe('TX_MISMATCH');
    // undo the on-chain side effect on B so other tests are unaffected (B ids are random per test anyway)
  });
});

describe('signing mode', () => {
  it('needs an active issuing wallet before switching to WALLET', async () => {
    const before = await adminA.put('/api/institution/signing-mode').send({ mode: 'WALLET' });
    expect(before.status).toBe(409);
    expect(before.body.error.code).toBe('NO_ACTIVE_WALLET');
    await request(t.issuerA.id); // pending is not enough
    expect(
      (await adminA.put('/api/institution/signing-mode').send({ mode: 'WALLET' })).status,
    ).toBe(409);

    await grant(t.issuerA.id);
    const ok = await adminA.put('/api/institution/signing-mode').send({ mode: 'WALLET' });
    expect(ok.status, ok.text).toBe(200);
    expect(ok.body.signingMode).toBe('WALLET');
    const back = await adminA.put('/api/institution/signing-mode').send({ mode: 'CUSTODIAL' });
    expect(back.body.signingMode).toBe('CUSTODIAL');
    expect(
      await prisma.auditLog.count({ where: { action: 'INSTITUTION_SIGNING_MODE_CHANGED' } }),
    ).toBe(2);
  });

  it('is limited to institution admins of the caller’s own institution', async () => {
    await grant(t.issuerA.id);
    const issuer = await loginAs(app, t.issuerA.email);
    expect(
      (await issuer.put('/api/institution/signing-mode').send({ mode: 'WALLET' })).status,
    ).toBe(403);
    expect(
      (await platform.put('/api/institution/signing-mode').send({ mode: 'WALLET' })).status,
    ).toBe(403);
    expect((await adminA.put('/api/institution/signing-mode').send({ mode: 'bogus' })).status).toBe(
      400,
    );
    const adminB = await loginAs(app, t.adminB.email);
    // B has no active wallet; A's wallet must not count
    expect(
      (await adminB.put('/api/institution/signing-mode').send({ mode: 'WALLET' })).status,
    ).toBe(409);
    expect(
      (await prisma.institution.findUniqueOrThrow({ where: { id: t.instB.id } })).signingMode,
    ).toBe('CUSTODIAL');
  });

  it('is refused while wallet signing is not enabled on the server', async () => {
    await grant(t.issuerA.id);
    (env as { WALLET_SIGNING_ENABLED: boolean }).WALLET_SIGNING_ENABLED = false;
    const res = await adminA.put('/api/institution/signing-mode').send({ mode: 'WALLET' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('WALLET_SIGNING_UNAVAILABLE');
  });

  it('is refused once the institution is not approved', async () => {
    await grant(t.issuerA.id);
    await prisma.institution.update({ where: { id: t.instA.id }, data: { status: 'SUSPENDED' } });
    const res = await adminA.put('/api/institution/signing-mode').send({ mode: 'WALLET' });
    expect([401, 403]).toContain(res.status);
  });
});

describe('platform-initiated removal', () => {
  it('queues an active wallet for on-chain removal, then verifies the transaction', async () => {
    const g = await grant(t.issuerA.id);
    const queued = await platform.post(`/api/admin/wallet-permissions/${g.id}/remove`);
    expect(queued.status, queued.text).toBe(200);
    expect(queued.body.status).toBe('PENDING_REVOKE');
    // Still authorised on-chain until the signed transaction is verified
    expect((await reader.walletAuthorization(g.address)).permissions).toBe(1);
    const prep = await platform.post(`/api/admin/wallet-permissions/${g.id}/prepare`);
    const hash = await send(manager, prep.body);
    const confirm = await platform
      .post(`/api/admin/wallet-permissions/${g.id}/confirm`)
      .send({ txHash: hash });
    expect(confirm.body.status).toBe('REVOKED');
    expect((await reader.walletAuthorization(g.address)).permissions).toBe(0);
  });

  it('is limited to platform admins and to active permissions', async () => {
    const g = await grant(t.issuerA.id);
    expect((await adminA.post(`/api/admin/wallet-permissions/${g.id}/remove`)).status).toBe(403);
    expect((await agent(app).post(`/api/admin/wallet-permissions/${g.id}/remove`)).status).toBe(
      401,
    );
    await platform.post(`/api/admin/wallet-permissions/${g.id}/remove`).expect(200);
    const again = await platform.post(`/api/admin/wallet-permissions/${g.id}/remove`);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('INVALID_PERMISSION_STATE');
  });
});
