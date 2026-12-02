import { buildSiweMessage, toChecksumAddress, WALLET_STATEMENTS } from '@certichain/shared';
import { getAddress, id as keccakLabel, Wallet } from 'ethers';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { envSchema } from '../src/config/env';
import { sha256Hex } from '../src/lib/security';
import { deleteExpiredWalletChallenges } from '../src/modules/wallet/wallet.service';
import {
  agent,
  certificateInput,
  createUser,
  issueCertificate,
  loginAs,
  makeApp,
  PASSWORD,
  prisma,
  resetDb,
  seedTenants,
  sessionCookie,
} from './helpers';

/**
 * Wallet authentication (Sign-In with Ethereum). Wallets are deterministic local test keys:
 * signatures are real secp256k1 signatures verified by the API. No blockchain transaction is sent.
 */
const app = makeApp();
const wallet = (label: string) => new Wallet(keccakLabel(`certichain-test-wallet:${label}`));
const LOCAL_CHAIN = 31337;
let t: Awaited<ReturnType<typeof seedTenants>>;

beforeEach(async () => {
  await resetDb();
  t = await seedTenants();
});

type Agent = ReturnType<typeof agent>;
type Purpose = 'LOGIN' | 'SIGNUP' | 'LINK';

async function requestChallenge(a: Agent, w: Wallet, purpose: Purpose, chainId = LOCAL_CHAIN) {
  const res = await a
    .post('/api/auth/wallet/challenge')
    .send({ address: w.address, chainId, purpose });
  expect(res.status, res.text).toBe(201);
  return res.body.message as string;
}

async function prove(a: Agent, w: Wallet, purpose: Purpose) {
  const message = await requestChallenge(a, w, purpose);
  return { message, signature: await w.signMessage(message) };
}

const linkDirectly = (userId: string, w: Wallet) =>
  prisma.userWallet.create({ data: { userId, address: w.address.toLowerCase() } });

async function walletLogin(w: Wallet) {
  const a = agent(app);
  const res = await a.post('/api/auth/wallet/login').send(await prove(a, w, 'LOGIN'));
  return { a, res };
}

const registration = (email: string) => ({
  institution: { name: 'Gamma Institute', contactEmail: 'office@gamma.edu' },
  admin: { name: 'Gina Admin', email },
});

describe('challenge', () => {
  it('issues an exact EIP-4361 message bound to this site, chain, wallet and purpose', async () => {
    const w = wallet('a');
    const message = await requestChallenge(agent(app), w, 'LOGIN');
    const lines = message.split('\n');
    expect(lines[0]).toBe('localhost:5173 wants you to sign in with your Ethereum account:');
    expect(lines[1]).toBe(w.address); // EIP-55 checksum form
    expect(lines[3]).toBe(WALLET_STATEMENTS.LOGIN);
    expect(message).toContain('\nURI: http://localhost:5173\nVersion: 1\nChain ID: 31337\nNonce: ');
    expect(message).toMatch(/\nIssued At: .+Z\nExpiration Time: .+Z$/);

    // Only a hash of the nonce is stored
    const nonce = /Nonce: (\w+)/.exec(message)![1]!;
    const row = await prisma.walletChallenge.findFirstOrThrow();
    expect(row).toMatchObject({
      nonceHash: sha256Hex(nonce),
      address: w.address.toLowerCase(),
      purpose: 'LOGIN',
      chainId: LOCAL_CHAIN,
      usedAt: null,
      userId: null,
    });
    expect(row.expiresAt.getTime() - row.createdAt.getTime()).toBeLessThanOrEqual(301_000);
  });

  it('accepts BSC Testnet and local chains only, and validates input', async () => {
    const a = agent(app);
    const w = wallet('a');
    await requestChallenge(a, w, 'LOGIN', 97);
    for (const chainId of [1, 56, 11155111]) {
      const res = await a
        .post('/api/auth/wallet/challenge')
        .send({ address: w.address, chainId, purpose: 'LOGIN' });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('UNSUPPORTED_CHAIN');
    }
    const bad = await a
      .post('/api/auth/wallet/challenge')
      .send({ address: '0x1234', chainId: 97, purpose: 'LOGIN' });
    expect(bad.status).toBe(400);
    const link = await a
      .post('/api/auth/wallet/challenge')
      .send({ address: w.address, chainId: 97, purpose: 'LINK' });
    expect(link.status).toBe(401);
  });

  it('publishes the wallet configuration', async () => {
    const res = await request(app).get('/api/auth/wallet/config');
    expect(res.body).toEqual({
      chainIds: [97, 31337],
      defaultChainId: 97,
      challengeTtlSeconds: 300,
      recentAuthMinutes: 15,
    });
  });

  it('builds addresses and messages exactly like ethers', () => {
    for (const label of ['a', 'b', 'c']) {
      const addr = wallet(label).address;
      expect(toChecksumAddress(addr.toLowerCase())).toBe(getAddress(addr.toLowerCase()));
    }
    expect(() =>
      buildSiweMessage({
        domain: 'x',
        uri: 'http://x',
        address: wallet('a').address,
        statement: 'two\nlines',
        chainId: 97,
        nonce: 'abcdef123456',
        issuedAt: new Date(),
        expirationTime: new Date(),
      }),
    ).toThrow();
  });
});

describe('wallet sign-in', () => {
  it('signs a linked user in with the existing session system', async () => {
    const w = wallet('alice');
    await linkDirectly(t.adminA.id, w);
    const { a, res } = await walletLogin(w);

    expect(res.status, res.text).toBe(200);
    expect(sessionCookie(res)).toBeDefined();
    expect(res.body.user).toMatchObject({ id: t.adminA.id, role: 'INSTITUTION_ADMIN' });
    expect(res.body.institution.id).toBe(t.instA.id);
    expect(res.body.authMethods).toEqual({ password: true, wallets: 1 });
    expect((await a.get('/api/auth/me')).status).toBe(200);

    const session = await prisma.session.findFirstOrThrow({ where: { userId: t.adminA.id } });
    expect(session).toMatchObject({ authMethod: 'WALLET', walletAddress: w.address.toLowerCase() });
    const linked = await prisma.userWallet.findFirstOrThrow();
    expect(linked.lastUsedAt).not.toBeNull();
    expect(await prisma.auditLog.count({ where: { action: 'AUTH_WALLET_LOGIN_SUCCEEDED' } })).toBe(
      1,
    );
  });

  it('keeps password sign-in working for the same user', async () => {
    await linkDirectly(t.adminA.id, wallet('alice'));
    const a = await loginAs(app, t.adminA.email);
    expect((await a.get('/api/auth/me')).body.authMethods).toEqual({ password: true, wallets: 1 });
    const session = await prisma.session.findFirstOrThrow({ where: { userId: t.adminA.id } });
    expect(session).toMatchObject({ authMethod: 'PASSWORD', walletAddress: null });
  });

  it('rejects signatures from a different wallet', async () => {
    const w = wallet('alice');
    await linkDirectly(t.adminA.id, w);
    const a = agent(app);
    const message = await requestChallenge(a, w, 'LOGIN');
    const res = await a
      .post('/api/auth/wallet/login')
      .send({ message, signature: await wallet('mallory').signMessage(message) });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_SIGNATURE');
    expect(sessionCookie(res)).toBeUndefined();
  });

  it('rejects malformed and meaningless signatures', async () => {
    const w = wallet('alice');
    await linkDirectly(t.adminA.id, w);
    const a = agent(app);
    const message = await requestChallenge(a, w, 'LOGIN');
    expect(
      (await a.post('/api/auth/wallet/login').send({ message, signature: '0x1234' })).status,
    ).toBe(400);
    const garbage = await a
      .post('/api/auth/wallet/login')
      .send({ message, signature: `0x${'11'.repeat(65)}` });
    expect(garbage.status).toBe(401);
    expect(garbage.body.error.code).toBe('INVALID_SIGNATURE');
  });

  it('rejects any change to the signed message (domain, chain, address, statement, nonce)', async () => {
    const w = wallet('alice');
    await linkDirectly(t.adminA.id, w);
    const a = agent(app);
    const message = await requestChallenge(a, w, 'LOGIN');
    const tampered = [
      message.replace('localhost:5173 wants', 'evil.example wants'),
      message.replace('URI: http://localhost:5173', 'URI: https://evil.example'),
      message.replace('Chain ID: 31337', 'Chain ID: 1'),
      message.replace(WALLET_STATEMENTS.LOGIN, 'Something else'),
      message.replace(/Expiration Time: .+$/, 'Expiration Time: 2999-01-01T00:00:00.000Z'),
      message.replace(/Nonce: \w+/, 'Nonce: abcdefabcdefabcd'),
    ];
    for (const m of tampered) {
      const res = await a
        .post('/api/auth/wallet/login')
        .send({ message: m, signature: await w.signMessage(m) });
      expect(res.status, m).toBe(401);
      expect(res.body.error.code).toBe('WALLET_AUTH_FAILED');
    }
    // The untouched original still works (none of the attempts consumed it)
    const ok = await a
      .post('/api/auth/wallet/login')
      .send({ message, signature: await w.signMessage(message) });
    expect(ok.status).toBe(200);
  });

  it('prevents replay: a signed challenge works exactly once', async () => {
    const w = wallet('alice');
    await linkDirectly(t.adminA.id, w);
    const a = agent(app);
    const proof = await prove(a, w, 'LOGIN');
    expect((await a.post('/api/auth/wallet/login').send(proof)).status).toBe(200);
    const replay = await agent(app).post('/api/auth/wallet/login').send(proof);
    expect(replay.status).toBe(401);
    expect(replay.body.error.code).toBe('WALLET_CHALLENGE_USED');
  });

  it('rejects expired challenges', async () => {
    const w = wallet('alice');
    await linkDirectly(t.adminA.id, w);
    const a = agent(app);
    const proof = await prove(a, w, 'LOGIN');
    await prisma.walletChallenge.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    const res = await a.post('/api/auth/wallet/login').send(proof);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('WALLET_CHALLENGE_EXPIRED');
  });

  it('consumes a challenge at most once under concurrency', async () => {
    const w = wallet('alice');
    await linkDirectly(t.adminA.id, w);
    const proof = await prove(agent(app), w, 'LOGIN');
    const results = await Promise.all(
      Array.from({ length: 6 }, () => agent(app).post('/api/auth/wallet/login').send(proof)),
    );
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.body.error?.code === 'WALLET_CHALLENGE_USED')).toHaveLength(5);
    expect(await prisma.session.count({ where: { userId: t.adminA.id } })).toBe(1);
  });

  it('never accepts a challenge created for another purpose', async () => {
    const w = wallet('alice');
    await linkDirectly(t.adminA.id, w);
    const a = agent(app);
    const signupProof = await prove(a, w, 'SIGNUP');
    const res = await a.post('/api/auth/wallet/login').send(signupProof);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('WALLET_PURPOSE_MISMATCH');

    const loginProof = await prove(a, wallet('new'), 'LOGIN');
    const reg = await a
      .post('/api/auth/wallet/register')
      .send({ proof: loginProof, ...registration('gina@gamma.edu') });
    expect(reg.status).toBe(401);
    expect(reg.body.error.code).toBe('WALLET_PURPOSE_MISMATCH');
  });

  it('only signs in wallets that are linked to an account (after proving ownership)', async () => {
    const { res } = await walletLogin(wallet('stranger'));
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('WALLET_NOT_LINKED');
    expect(await prisma.auditLog.count({ where: { action: 'AUTH_WALLET_LOGIN_FAILED' } })).toBe(1);
  });

  it('refuses disabled users and suspended or rejected institutions', async () => {
    const w = wallet('alice');
    await linkDirectly(t.adminA.id, w);
    await prisma.user.update({ where: { id: t.adminA.id }, data: { status: 'DISABLED' } });
    let { res } = await walletLogin(w);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ACCOUNT_DISABLED');

    await prisma.user.update({ where: { id: t.adminA.id }, data: { status: 'ACTIVE' } });
    for (const status of ['SUSPENDED', 'REJECTED'] as const) {
      await prisma.institution.update({ where: { id: t.instA.id }, data: { status } });
      ({ res } = await walletLogin(w));
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe(`INSTITUTION_${status}`);
    }
  });

  it('gives a wallet user exactly their own role and institution, nothing more', async () => {
    const w = wallet('ian');
    await linkDirectly(t.issuerB.id, w);
    const { a, res } = await walletLogin(w);
    expect(res.body.user).toMatchObject({ role: 'ISSUER', institutionId: t.instB.id });

    const other = await issueCertificate(await loginAs(app, t.adminA.email));
    expect((await a.get(`/api/certificates/${other.id}`)).status).toBe(404); // other institution
    expect((await a.get('/api/users')).status).toBe(403); // admin-only
    expect((await a.get('/api/admin/institutions')).status).toBe(403); // platform-only
  });
});

describe('wallet sign-up', () => {
  it('registers a PENDING institution secured by the wallet, granting no issuing rights', async () => {
    const w = wallet('gina');
    const a = agent(app);
    const res = await a
      .post('/api/auth/wallet/register')
      .send({ proof: await prove(a, w, 'SIGNUP'), ...registration('gina@gamma.edu') });

    expect(res.status, res.text).toBe(201);
    expect(res.body.user).toMatchObject({ role: 'INSTITUTION_ADMIN', email: 'gina@gamma.edu' });
    expect(res.body.institution.status).toBe('PENDING');
    expect(res.body.authMethods).toEqual({ password: false, wallets: 1 });

    const user = await prisma.user.findUniqueOrThrow({ where: { email: 'gina@gamma.edu' } });
    expect(user.passwordHash).toBeNull();
    expect(await prisma.userWallet.count({ where: { userId: user.id } })).toBe(1);

    // Pending institutions cannot issue, whatever wallet signed up
    const issue = await a.post('/api/certificates').send(certificateInput());
    expect(issue.status).toBe(403);
    expect(issue.body.error.code).toBe('INSTITUTION_NOT_APPROVED');

    // And the wallet can be used to sign in again
    await a.post('/api/auth/logout');
    expect((await walletLogin(w)).res.status).toBe(200);
  });

  it('wallet-only accounts never authenticate through a password fallback', async () => {
    const w = wallet('gina');
    const a = agent(app);
    await a
      .post('/api/auth/wallet/register')
      .send({ proof: await prove(a, w, 'SIGNUP'), ...registration('gina@gamma.edu') });
    for (const password of ['', 'null', PASSWORD, 'x'.repeat(20)]) {
      const res = await agent(app)
        .post('/api/auth/login')
        .send({ email: 'gina@gamma.edu', password });
      expect([400, 401]).toContain(res.status);
      expect(sessionCookie(res)).toBeUndefined();
    }
    const change = await a
      .post('/api/auth/change-password')
      .send({ currentPassword: 'anything', newPassword: 'a-brand-new-password' });
    expect(change.status).toBe(409);
    expect(change.body.error.code).toBe('NO_PASSWORD');
  });

  it('rejects a wallet that is already linked, and a taken email without burning the signature', async () => {
    const w = wallet('alice');
    await linkDirectly(t.adminA.id, w);
    const a = agent(app);
    const taken = await a
      .post('/api/auth/wallet/register')
      .send({ proof: await prove(a, w, 'SIGNUP'), ...registration('new@gamma.edu') });
    expect(taken.status).toBe(409);
    expect(taken.body.error.code).toBe('WALLET_IN_USE');

    const fresh = wallet('fresh');
    const proof = await prove(a, fresh, 'SIGNUP');
    const emailTaken = await a
      .post('/api/auth/wallet/register')
      .send({ proof, ...registration(t.adminA.email) });
    expect(emailTaken.status).toBe(409);
    expect(emailTaken.body.error.code).toBe('EMAIL_IN_USE');
    const retry = await a
      .post('/api/auth/wallet/register')
      .send({ proof, ...registration('ok@gamma.edu') });
    expect(retry.status).toBe(201);
  });

  it('lets only one of two concurrent sign-ups claim the same wallet', async () => {
    const w = wallet('race');
    const a = agent(app);
    const [p1, p2] = [await prove(a, w, 'SIGNUP'), await prove(a, w, 'SIGNUP')];
    const results = await Promise.all([
      agent(app)
        .post('/api/auth/wallet/register')
        .send({ proof: p1, ...registration('r1@gamma.edu') }),
      agent(app)
        .post('/api/auth/wallet/register')
        .send({ proof: p2, ...registration('r2@gamma.edu') }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await prisma.userWallet.count()).toBe(1);
  });

  it('accepts an invitation with a wallet, taking the role from the invitation only', async () => {
    const admin = await loginAs(app, t.adminA.email);
    const invite = await admin
      .post('/api/invitations')
      .send({ email: 'isa@alpha.edu', role: 'ISSUER' });
    expect(invite.status, invite.text).toBe(201);
    const token = new URL(invite.body.inviteUrl).pathname.split('/').pop()!;

    const w = wallet('isa');
    const a = agent(app);
    const res = await a
      .post(`/api/auth/invitations/${token}/accept-wallet`)
      .send({ name: 'Isa Issuer', proof: await prove(a, w, 'SIGNUP') });
    expect(res.status, res.text).toBe(201);
    expect(res.body.user).toMatchObject({ role: 'ISSUER', institutionId: t.instA.id });
    expect(res.body.authMethods).toEqual({ password: false, wallets: 1 });

    const again = await agent(app)
      .post(`/api/auth/invitations/${token}/accept-wallet`)
      .send({ name: 'Isa Issuer', proof: await prove(agent(app), wallet('other'), 'SIGNUP') });
    expect(again.status).toBe(410);
  });
});

describe('linking and unlinking wallets', () => {
  async function linkVia(a: Agent, w: Wallet) {
    return a.post('/api/wallets').send(await prove(a, w, 'LINK'));
  }

  it('links a wallet after a recent sign-in, with audit, granting nothing else', async () => {
    const a = await loginAs(app, t.issuerA.email);
    const w = wallet('ian');
    const res = await linkVia(a, w);
    expect(res.status, res.text).toBe(201);
    expect(res.body.wallets).toHaveLength(1);
    expect(res.body.wallets[0]).toMatchObject({ address: w.address.toLowerCase() });
    expect(res.body.hasPassword).toBe(true);
    expect(await prisma.auditLog.count({ where: { action: 'WALLET_LINKED' } })).toBe(1);
    const me = (await a.get('/api/auth/me')).body;
    expect(me.user.role).toBe('ISSUER');
    expect(me.authMethods).toEqual({ password: true, wallets: 1 });
  });

  it('requires a recent sign-in for linking, unlinking and setting a password', async () => {
    const a = await loginAs(app, t.adminA.email);
    const w = wallet('alice');
    const linked = await linkVia(a, w);
    await prisma.session.updateMany({
      where: { userId: t.adminA.id },
      data: { authenticatedAt: new Date(Date.now() - 16 * 60_000) },
    });
    const late = await linkVia(a, wallet('second'));
    expect(late.status).toBe(403);
    expect(late.body.error.code).toBe('RECENT_AUTH_REQUIRED');
    const unlink = await a.delete(`/api/wallets/${linked.body.wallets[0].id}`);
    expect(unlink.status).toBe(403);
    expect(unlink.body.error.code).toBe('RECENT_AUTH_REQUIRED');
    const setPw = await a
      .post('/api/auth/set-password')
      .send({ newPassword: 'a-brand-new-password' });
    expect(setPw.status).toBe(403);
  });

  it("never lets one account use another account's link challenge", async () => {
    const victim = await loginAs(app, t.adminA.email);
    const attacker = await loginAs(app, t.adminB.email);
    const w = wallet('attacker');
    const message = await requestChallenge(victim, w, 'LINK');
    const res = await attacker
      .post('/api/wallets')
      .send({ message, signature: await w.signMessage(message) });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('WALLET_CHALLENGE_MISMATCH');
    expect(await prisma.userWallet.count()).toBe(0);
  });

  it('detects duplicates and enforces the per-user wallet limit', async () => {
    const a = await loginAs(app, t.adminA.email);
    const b = await loginAs(app, t.adminB.email);
    const shared = wallet('shared');
    expect((await linkVia(a, shared)).status).toBe(201);
    const again = await linkVia(a, shared);
    expect(again.body.error.code).toBe('WALLET_ALREADY_LINKED');
    const other = await linkVia(b, shared);
    expect(other.status).toBe(409);
    expect(other.body.error.code).toBe('WALLET_IN_USE');

    expect((await linkVia(a, wallet('two'))).status).toBe(201);
    expect((await linkVia(a, wallet('three'))).status).toBe(201);
    const fourth = await linkVia(a, wallet('four'));
    expect(fourth.status).toBe(409);
    expect(fourth.body.error.code).toBe('WALLET_LIMIT_REACHED');
  });

  it('unlinks a wallet and ends the sessions that were signed in with it', async () => {
    const w = wallet('alice');
    const owner = await loginAs(app, t.adminA.email);
    const linked = await linkVia(owner, w);
    const { a: walletSession } = await walletLogin(w);
    expect((await walletSession.get('/api/auth/me')).status).toBe(200);

    const res = await owner.delete(`/api/wallets/${linked.body.wallets[0].id}`);
    expect(res.status, res.text).toBe(200);
    expect(res.body.wallets).toHaveLength(0);
    expect((await walletSession.get('/api/auth/me')).status).toBe(401);
    expect((await owner.get('/api/auth/me')).status).toBe(200);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'WALLET_UNLINKED' } });
    expect(audit.metadata).toMatchObject({ address: w.address.toLowerCase(), sessionsEnded: 1 });
    expect((await walletLogin(w)).res.body.error.code).toBe('WALLET_NOT_LINKED');
  });

  it("cannot unlink another user's wallet", async () => {
    const victim = await loginAs(app, t.adminA.email);
    const linked = await linkVia(victim, wallet('alice'));
    const attacker = await loginAs(app, t.adminB.email);
    const res = await attacker.delete(`/api/wallets/${linked.body.wallets[0].id}`);
    expect(res.status).toBe(404);
    expect(await prisma.userWallet.count()).toBe(1);
  });

  it('protects the last sign-in method of wallet-only accounts until a password is set', async () => {
    const w = wallet('gina');
    const a = agent(app);
    await a
      .post('/api/auth/wallet/register')
      .send({ proof: await prove(a, w, 'SIGNUP'), ...registration('gina@gamma.edu') });
    const list = (await a.get('/api/wallets')).body;
    expect(list.hasPassword).toBe(false);
    const blocked = await a.delete(`/api/wallets/${list.wallets[0].id}`);
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe('LAST_SIGN_IN_METHOD');

    // Setting a password needs no current password, but only once
    const second = await loginAs(app, t.adminB.email); // unrelated session, untouched
    expect(
      (await a.post('/api/auth/set-password').send({ newPassword: 'gina-new-password-1' })).status,
    ).toBe(204);
    const twice = await a
      .post('/api/auth/set-password')
      .send({ newPassword: 'gina-new-password-2' });
    expect(twice.status).toBe(409);
    expect(twice.body.error.code).toBe('PASSWORD_ALREADY_SET');
    expect(await prisma.auditLog.count({ where: { action: 'AUTH_PASSWORD_SET' } })).toBe(1);
    expect((await second.get('/api/auth/me')).status).toBe(200);

    expect((await a.delete(`/api/wallets/${list.wallets[0].id}`)).status).toBe(200);
    expect(
      (
        await loginAs(app, 'gina@gamma.edu', 'gina-new-password-1').then((s) =>
          s.get('/api/auth/me'),
        )
      ).status,
    ).toBe(200);
  });

  it('a password account may unlink its only wallet', async () => {
    const a = await loginAs(app, t.adminA.email);
    const linked = await linkVia(a, wallet('alice'));
    expect((await a.delete(`/api/wallets/${linked.body.wallets[0].id}`)).status).toBe(200);
    expect((await a.get('/api/auth/me')).body.authMethods).toEqual({ password: true, wallets: 0 });
  });
});

describe('housekeeping and configuration', () => {
  it('removes challenges an hour after they expire', async () => {
    const a = agent(app);
    await requestChallenge(a, wallet('a'), 'LOGIN');
    await requestChallenge(a, wallet('b'), 'LOGIN');
    await prisma.walletChallenge.updateMany({
      where: { address: wallet('a').address.toLowerCase() },
      data: { expiresAt: new Date(Date.now() - 2 * 3_600_000) },
    });
    expect(await deleteExpiredWalletChallenges()).toBe(1);
    expect(await prisma.walletChallenge.count()).toBe(1);
  });

  it('never allows the local development chain in production', () => {
    const base = {
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
      VERIFICATION_IP_HMAC_SECRET: 'k'.repeat(32),
      APP_URL: 'https://verify.example.org',
    };
    expect(envSchema.safeParse({ ...base, WALLET_AUTH_CHAIN_IDS: '97,31337' }).success).toBe(false);
    expect(envSchema.safeParse({ ...base, WALLET_AUTH_CHAIN_IDS: '97' }).success).toBe(true);
  });

  it('does not affect users who never use a wallet', async () => {
    const plain = await createUser({ role: 'ISSUER', institutionId: t.instA.id });
    const a = await loginAs(app, plain.email);
    expect((await a.get('/api/wallets')).body).toMatchObject({ wallets: [], hasPassword: true });
  });
});

describe('origins, cookies and CORS (localhost and authorised HTTPS dev tunnels)', () => {
  const TUNNEL = 'https://dev-tunnel.example.test';

  it('binds the sign-in message to the origin the user is actually on', async () => {
    const w = wallet('tunnel');
    const res = await request(app)
      .post('/api/auth/wallet/challenge')
      .set('Origin', TUNNEL)
      .send({ address: w.address, chainId: LOCAL_CHAIN, purpose: 'LOGIN' });
    expect(res.status, res.text).toBe(201);
    const lines = res.body.message.split('\n');
    expect(lines[0]).toBe(
      'dev-tunnel.example.test wants you to sign in with your Ethereum account:',
    );
    expect(res.body.message).toContain(`\nURI: ${TUNNEL}\n`);
  });

  it('completes wallet sign-in through an authorised tunnel and sets a working session cookie', async () => {
    const w = wallet('tunnel-login');
    await linkDirectly(t.adminA.id, w);
    const a = request.agent(app).set('Origin', TUNNEL);
    const challenge = await a
      .post('/api/auth/wallet/challenge')
      .send({ address: w.address, chainId: LOCAL_CHAIN, purpose: 'LOGIN' });
    const message = challenge.body.message as string;
    const login = await a
      .post('/api/auth/wallet/login')
      .send({ message, signature: await w.signMessage(message) });
    expect(login.status, login.text).toBe(200);
    expect(login.body.user.role).toBe('INSTITUTION_ADMIN');
    expect(login.headers['set-cookie']?.[0]).toMatch(/^cc_session=.*HttpOnly.*SameSite=Lax/);
    expect((await a.get('/api/auth/me')).status).toBe(200); // the cookie authenticates the next request
  });

  it('answers CORS preflights only for listed origins', async () => {
    const ok = await request(app).options('/api/auth/wallet/login').set('Origin', TUNNEL);
    expect(ok.headers['access-control-allow-origin']).toBe(TUNNEL);
    expect(ok.headers['access-control-allow-credentials']).toBe('true');
    const bad = await request(app)
      .options('/api/auth/wallet/login')
      .set('Origin', 'https://evil.example');
    expect(bad.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('refuses unlisted origins and says how to authorise a tunnel in development', async () => {
    const w = wallet('evil');
    const res = await request(app)
      .post('/api/auth/wallet/challenge')
      .set('Origin', 'https://other-tunnel.example')
      .send({ address: w.address, chainId: LOCAL_CHAIN, purpose: 'LOGIN' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('BAD_ORIGIN');
    expect(res.body.error.message).toContain('WEB_ORIGIN');
  });

  it('a platform admin signing in with a wallet is identified by role, not by wallet', async () => {
    const w = wallet('platform');
    await linkDirectly(t.platformAdmin.id, w);
    const { a, res } = await walletLogin(w);
    expect(res.status).toBe(200);
    expect(res.body.user.role).toBe('PLATFORM_ADMIN');
    expect(res.body.institution).toBeNull();
    expect((await a.get('/api/admin/institutions')).status).toBe(200);
    expect((await a.get('/api/institution')).status).toBe(403);
  });
});
