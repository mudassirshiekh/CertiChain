import {
  buildSiweMessage,
  getChain,
  siweNonce,
  WALLET_STATEMENTS,
  type WalletAcceptInvitationInput,
  type WalletChallengeInput,
  type WalletChallengePurpose,
  type WalletProofInput,
  type WalletRegisterInput,
  type WalletStudentRegisterInput,
} from '@certichain/shared';
import { verifyMessage } from 'ethers';
import type { Request } from 'express';
import { randomBytes } from 'node:crypto';
import { env } from '../../config/env';
import { prisma, type Db } from '../../db/prisma';
import {
  badRequest,
  conflict,
  forbidden,
  HttpError,
  notFound,
  unauthorized,
} from '../../lib/errors';
import { sha256Hex } from '../../lib/security';
import { reconcileUnlinkedWallet } from './permissions.service';
import { recordAudit } from '../audit/audit.service';
import {
  assertAccountUsable,
  assertEmailAvailable,
  assertRecentAuthentication,
  createInstitutionAccount,
  createStudentAccount,
  getMe,
} from '../auth/auth.service';
import { createSession, revokeWalletSessions } from '../auth/session';
import { isUniqueViolation } from '../certificates/issuance';
import { createInvitedUser, findUsableInvitation } from '../users/invitations.service';

/**
 * Wallet (MetaMask) authentication with Sign-In with Ethereum (EIP-4361).
 *
 * Security model:
 *  - A wallet only proves identity. Roles, institutions and smart-contract permissions never come
 *    from a wallet: they come from the user record (and, for contracts, the issuer manager).
 *  - The server builds and stores the exact message; the signed text must match it byte for byte,
 *    so domain, URI, chain id, address, purpose statement and validity window cannot be altered.
 *  - Challenges are purpose-bound (LOGIN / SIGNUP / LINK), short-lived and single-use; consumption
 *    is one conditional UPDATE, so concurrent or replayed submissions succeed at most once.
 *  - Signing a message sends no transaction and costs no gas.
 */

export const MAX_WALLETS_PER_USER = 3;

const authFailed = (message: string, code = 'WALLET_AUTH_FAILED') =>
  new HttpError(401, code, message);

/** Public settings the web app needs to drive MetaMask. */
export function walletAuthConfig() {
  return {
    chainIds: env.WALLET_AUTH_CHAIN_IDS,
    defaultChainId: env.WALLET_AUTH_CHAIN_IDS[0]!,
    challengeTtlSeconds: env.WALLET_CHALLENGE_TTL_SECONDS,
    recentAuthMinutes: env.RECENT_AUTH_MINUTES,
  };
}

/**
 * The site the user signs in to: EIP-4361 domain (host) and URI (origin). It is the origin of the
 * page making the request when that origin is one of WEB_ORIGIN (localhost, or an authorised HTTPS
 * dev tunnel), so MetaMask's domain check matches the address bar. Any other origin falls back to
 * APP_URL; cross-origin POSTs from unlisted origins are already refused by the origin check.
 */
function site(req: Request) {
  const forwarded = req.get('x-forwarded-host') ?? req.get('host');
  const proto = req.get('x-forwarded-proto')?.split(',')[0]?.trim() ?? req.protocol;
  let referer: string | undefined;
  try {
    referer = req.get('referer') ? new URL(req.get('referer')!).origin : undefined;
  } catch {
    referer = undefined;
  }
  // Some tunnels/proxies drop `Origin`: fall back to Referer, then the public host the request came in on
  const candidates = [
    req.get('origin'),
    referer,
    forwarded ? `${proto}://${forwarded}` : undefined,
  ];
  const origin = candidates.find((c): c is string => !!c && env.WEB_ORIGIN.includes(c));
  const url = new URL(origin ?? env.APP_URL);
  return { domain: url.host, uri: url.origin };
}

export async function createWalletChallenge(input: WalletChallengeInput, req: Request) {
  if (!env.WALLET_AUTH_CHAIN_IDS.includes(input.chainId) || !getChain(input.chainId)) {
    throw badRequest(
      'This network is not supported for signing in. Switch your wallet to a supported network.',
      'UNSUPPORTED_CHAIN',
      { chainIds: env.WALLET_AUTH_CHAIN_IDS },
    );
  }
  if (input.purpose === 'LINK' && !req.auth) throw unauthorized();

  const nonce = randomBytes(16).toString('hex');
  const issuedAt = new Date();
  const expiresAt = new Date(issuedAt.getTime() + env.WALLET_CHALLENGE_TTL_SECONDS * 1000);
  const { domain, uri } = site(req);
  const message = buildSiweMessage({
    domain,
    uri,
    address: input.address,
    statement: WALLET_STATEMENTS[input.purpose],
    chainId: input.chainId,
    nonce,
    issuedAt,
    expirationTime: expiresAt,
  });

  await prisma.walletChallenge.create({
    data: {
      nonceHash: sha256Hex(nonce),
      address: input.address,
      purpose: input.purpose,
      chainId: input.chainId,
      userId: input.purpose === 'LINK' ? req.auth!.user.id : null,
      message,
      expiresAt,
    },
  });
  return { message, expiresAt: expiresAt.toISOString() };
}

/**
 * Verifies a signed challenge and consumes it. Returns the proven (lower-case) wallet address.
 * Never reveals whether the address has an account: that is only checked after this succeeds.
 */
export async function consumeWalletProof(
  proof: WalletProofInput,
  purpose: WalletChallengePurpose,
  userId: string | null,
): Promise<{ address: string; chainId: number }> {
  const nonce = siweNonce(proof.message);
  const challenge = nonce
    ? await prisma.walletChallenge.findUnique({ where: { nonceHash: sha256Hex(nonce) } })
    : null;
  // Exact match: any change to domain, URI, chain id, address, statement or dates invalidates it
  if (!challenge || challenge.message !== proof.message) {
    throw authFailed('This sign-in request is not valid. Please start again.');
  }
  if (challenge.purpose !== purpose) {
    throw authFailed(
      'This signature was created for a different action. Please start again.',
      'WALLET_PURPOSE_MISMATCH',
    );
  }
  if (challenge.userId !== userId) {
    throw forbidden('This request belongs to a different account.', 'WALLET_CHALLENGE_MISMATCH');
  }

  let signer: string;
  try {
    signer = verifyMessage(proof.message, proof.signature).toLowerCase();
  } catch {
    throw authFailed('The wallet signature is not valid.', 'INVALID_SIGNATURE');
  }
  if (signer !== challenge.address) {
    throw authFailed(
      'The signature was not made by the requested wallet. Make sure the right MetaMask account is selected.',
      'INVALID_SIGNATURE',
    );
  }

  // Single use, atomically: concurrent or replayed submissions succeed at most once
  const now = new Date();
  const { count } = await prisma.walletChallenge.updateMany({
    where: { id: challenge.id, usedAt: null, expiresAt: { gt: now } },
    data: { usedAt: now },
  });
  if (count !== 1) {
    throw challenge.expiresAt.getTime() <= now.getTime()
      ? authFailed('This sign-in request expired. Please try again.', 'WALLET_CHALLENGE_EXPIRED')
      : authFailed(
          'This sign-in request was already used. Please try again.',
          'WALLET_CHALLENGE_USED',
        );
  }
  if (!env.WALLET_AUTH_CHAIN_IDS.includes(challenge.chainId)) {
    throw authFailed('This network is no longer supported for signing in.', 'UNSUPPORTED_CHAIN');
  }
  return { address: challenge.address, chainId: challenge.chainId };
}

async function assertWalletAvailable(address: string) {
  if (await prisma.userWallet.findUnique({ where: { address }, select: { id: true } })) {
    throw conflict('This wallet is already linked to a CertiChain account.', 'WALLET_IN_USE');
  }
}

const walletInUse = () =>
  conflict('This wallet is already linked to a CertiChain account.', 'WALLET_IN_USE');

async function addWallet(
  tx: Db,
  userId: string,
  institutionId: string | null,
  address: string,
  via: 'SIGNUP' | 'LINK',
  req: Request,
) {
  await tx.userWallet.create({
    data: { userId, address, ...(via === 'SIGNUP' && { lastUsedAt: new Date() }) },
  });
  await recordAudit(tx, {
    action: 'WALLET_LINKED',
    actorUserId: userId,
    institutionId,
    entityType: 'user',
    entityId: userId,
    metadata: { address, via },
    req,
  });
}

// ─────────────────────────────────── Sign in ───────────────────────────────────

export async function walletLogin(proof: WalletProofInput, req: Request) {
  let address: string;
  try {
    ({ address } = await consumeWalletProof(proof, 'LOGIN', null));
  } catch (err) {
    await recordAudit(prisma, {
      action: 'AUTH_WALLET_LOGIN_FAILED',
      metadata: { reason: err instanceof HttpError ? err.code : 'ERROR' },
      req,
    });
    throw err;
  }

  const wallet = await prisma.userWallet.findUnique({
    where: { address },
    include: { user: { include: { institution: { select: { status: true } } } } },
  });
  if (!wallet) {
    await recordAudit(prisma, {
      action: 'AUTH_WALLET_LOGIN_FAILED',
      metadata: { reason: 'WALLET_NOT_LINKED', address },
      req,
    });
    throw authFailed(
      'No CertiChain account uses this wallet. Sign in with your email and password, then link the wallet in Settings.',
      'WALLET_NOT_LINKED',
    );
  }
  const { user } = wallet;
  const audit = { actorUserId: user.id, institutionId: user.institutionId, req };
  try {
    assertAccountUsable(user);
  } catch (err) {
    await recordAudit(prisma, {
      ...audit,
      action: 'AUTH_WALLET_LOGIN_FAILED',
      metadata: { reason: err instanceof HttpError ? err.code : 'ERROR', address },
    });
    throw err;
  }

  // Session fixation defence: discard any session the browser already had
  if (req.auth) await prisma.session.deleteMany({ where: { id: req.auth.sessionId } });

  const now = new Date();
  await prisma.userWallet.update({ where: { id: wallet.id }, data: { lastUsedAt: now } });
  await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: now } });
  const token = await createSession(prisma, user.id, req, {
    method: 'WALLET',
    walletAddress: address,
  });
  await recordAudit(prisma, {
    ...audit,
    action: 'AUTH_WALLET_LOGIN_SUCCEEDED',
    metadata: { address },
  });
  return { token, ...(await getMe(user.id)) };
}

// ─────────────────────────────────── Sign up ───────────────────────────────────

/**
 * Institution self-registration secured by a wallet. Same policy as password registration:
 * a PENDING institution that cannot issue until a platform admin approves it.
 */
export async function walletRegister(input: WalletRegisterInput, req: Request) {
  // Cheap checks first, so an easily fixed form error does not burn the user's signature
  await assertEmailAvailable(input.admin.email);
  const { address } = await consumeWalletProof(input.proof, 'SIGNUP', null);
  await assertWalletAvailable(address);
  try {
    const result = await createInstitutionAccount(
      { institution: input.institution, admin: input.admin },
      null,
      req,
      { method: 'WALLET', walletAddress: address },
      (tx, userId, institutionId) => addWallet(tx, userId, institutionId, address, 'SIGNUP', req),
    );
    return { ...result, ...(await getMe(result.user.id)) };
  } catch (err) {
    if (isUniqueViolation(err)) throw walletInUse();
    throw err;
  }
}

/** Student sign-up secured by a wallet: a personal account with no institution or admin rights. */
export async function walletRegisterStudent(input: WalletStudentRegisterInput, req: Request) {
  await assertEmailAvailable(input.email);
  const { address } = await consumeWalletProof(input.proof, 'SIGNUP', null);
  await assertWalletAvailable(address);
  try {
    const result = await createStudentAccount(
      { name: input.name, email: input.email },
      null,
      req,
      { method: 'WALLET', walletAddress: address },
      (tx, userId) => addWallet(tx, userId, null, address, 'SIGNUP', req),
    );
    return { token: result.token, ...(await getMe(result.user.id)) };
  } catch (err) {
    if (isUniqueViolation(err)) throw walletInUse();
    throw err;
  }
}

/** Accepts an invitation with a wallet. The role comes from the invitation only. */
export async function walletAcceptInvitation(
  token: string,
  input: WalletAcceptInvitationInput,
  req: Request,
) {
  const invitation = await findUsableInvitation(token);
  await assertEmailAvailable(invitation.email);
  const { address } = await consumeWalletProof(input.proof, 'SIGNUP', null);
  await assertWalletAvailable(address);
  try {
    const result = await createInvitedUser(
      invitation,
      input.name,
      null,
      req,
      { method: 'WALLET', walletAddress: address },
      (tx, userId) => addWallet(tx, userId, invitation.institutionId, address, 'SIGNUP', req),
    );
    return { token: result.token, ...(await getMe(result.user.id)) };
  } catch (err) {
    if (isUniqueViolation(err)) throw walletInUse();
    throw err;
  }
}

// ──────────────────────────────── Manage wallets ────────────────────────────────

export async function listWallets(req: Request) {
  const auth = req.auth!;
  const [wallets, user] = await Promise.all([
    prisma.userWallet.findMany({
      where: { userId: auth.user.id },
      select: { id: true, address: true, createdAt: true, lastUsedAt: true },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.user.findUniqueOrThrow({
      where: { id: auth.user.id },
      select: { passwordHash: true },
    }),
  ]);
  return {
    wallets: wallets.map((w) => ({ ...w, currentSession: w.address === auth.walletAddress })),
    hasPassword: user.passwordHash !== null,
    maxWallets: MAX_WALLETS_PER_USER,
    recentAuthUntil: new Date(
      auth.authenticatedAt.getTime() + env.RECENT_AUTH_MINUTES * 60_000,
    ).toISOString(),
  };
}

/** Serializes sign-in method changes per user (limit and last-method checks are race-free). */
const lockUser = (tx: Db, userId: string) =>
  tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE`;

/**
 * Links a wallet to the signed-in user. Needs a recent sign-in (so a stolen, older session cannot
 * add an attacker's wallet) and a fresh signature from the wallet itself. Grants nothing else.
 */
export async function linkWallet(proof: WalletProofInput, req: Request) {
  const auth = req.auth!;
  assertRecentAuthentication(req);
  const { address } = await consumeWalletProof(proof, 'LINK', auth.user.id);

  const existing = await prisma.userWallet.findUnique({ where: { address } });
  if (existing) {
    throw existing.userId === auth.user.id
      ? conflict('This wallet is already linked to your account.', 'WALLET_ALREADY_LINKED')
      : walletInUse();
  }
  try {
    await prisma.$transaction(async (tx) => {
      await lockUser(tx, auth.user.id);
      const count = await tx.userWallet.count({ where: { userId: auth.user.id } });
      if (count >= MAX_WALLETS_PER_USER) {
        throw conflict(
          `You can link at most ${MAX_WALLETS_PER_USER} wallets. Unlink one first.`,
          'WALLET_LIMIT_REACHED',
        );
      }
      await addWallet(tx, auth.user.id, auth.user.institutionId, address, 'LINK', req);
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw walletInUse();
    throw err;
  }
  return listWallets(req);
}

/**
 * Unlinks a wallet. Needs a recent sign-in, refuses to remove the account's last sign-in method,
 * and ends every other session that was signed in with that wallet.
 */
export async function unlinkWallet(id: string, req: Request) {
  const auth = req.auth!;
  assertRecentAuthentication(req);
  await prisma.$transaction(async (tx) => {
    await lockUser(tx, auth.user.id);
    const wallet = await tx.userWallet.findFirst({ where: { id, userId: auth.user.id } });
    if (!wallet) throw notFound('Wallet not found');
    const [user, count] = await Promise.all([
      tx.user.findUniqueOrThrow({ where: { id: auth.user.id }, select: { passwordHash: true } }),
      tx.userWallet.count({ where: { userId: auth.user.id } }),
    ]);
    if (user.passwordHash === null && count <= 1) {
      throw conflict(
        'This wallet is your only way to sign in. Set a password or link another wallet first.',
        'LAST_SIGN_IN_METHOD',
      );
    }
    await reconcileUnlinkedWallet(tx, wallet.id, req);
    await tx.userWallet.delete({ where: { id: wallet.id } });
    const sessionsEnded = await revokeWalletSessions(
      tx,
      auth.user.id,
      wallet.address,
      auth.sessionId,
    );
    await recordAudit(tx, {
      action: 'WALLET_UNLINKED',
      actorUserId: auth.user.id,
      institutionId: auth.user.institutionId,
      entityType: 'user',
      entityId: auth.user.id,
      metadata: { address: wallet.address, sessionsEnded },
      req,
    });
  });
  return listWallets(req);
}

/** Housekeeping: challenges are useless an hour after they expire. */
export async function deleteExpiredWalletChallenges() {
  const { count } = await prisma.walletChallenge.deleteMany({
    where: { expiresAt: { lt: new Date(Date.now() - 3_600_000) } },
  });
  return count;
}
