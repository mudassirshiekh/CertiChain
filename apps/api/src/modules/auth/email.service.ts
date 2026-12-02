import { randomBytes } from 'node:crypto';
import type { Request } from 'express';
import { env } from '../../config/env';
import { prisma } from '../../db/prisma';
import type { UserTokenPurpose } from '../../generated/prisma/client';
import { badRequest } from '../../lib/errors';
import { logger } from '../../lib/logger';
import { mailMode, sendMail } from '../../lib/mailer';
import { hashPassword, sha256Hex } from '../../lib/security';
import { recordAudit } from '../audit/audit.service';
import { revokeUserSessions, BLOCKED_INSTITUTION_STATUSES } from './session';

const MINUTE = 60_000;

/** Background email work in flight; lets tests and shutdown wait for it. */
const inflight = new Set<Promise<unknown>>();
const track = <T>(p: Promise<T>) => {
  inflight.add(p);
  void p.finally(() => inflight.delete(p)).catch(() => undefined);
  return p;
};
export const flushEmailTasks = async () => {
  while (inflight.size > 0) await Promise.allSettled([...inflight]);
};
const INVALID = 'This link is invalid, has expired or was already used. Request a new one.';

const appBase = () =>
  (env.APP_URL ?? env.WEB_ORIGIN[0] ?? 'http://localhost:5173').replace(/\/$/, '');
const newToken = () => randomBytes(32).toString('base64url'); // 256 bits; only its SHA-256 is stored

const ttlMs = (p: UserTokenPurpose) =>
  p === 'VERIFY_EMAIL'
    ? env.EMAIL_VERIFY_TTL_HOURS * 60 * MINUTE
    : env.PASSWORD_RESET_TTL_MINUTES * MINUTE;

/** Void older unused tokens of this kind, then issue one. Returns the raw token (never stored). */
async function issueToken(user: { id: string; email: string }, purpose: UserTokenPurpose) {
  const token = newToken();
  const now = new Date();
  await prisma.$transaction([
    prisma.userToken.updateMany({
      where: { userId: user.id, purpose, usedAt: null },
      data: { usedAt: now },
    }),
    prisma.userToken.create({
      data: {
        userId: user.id,
        purpose,
        tokenHash: sha256Hex(token),
        email: user.email,
        expiresAt: new Date(now.getTime() + ttlMs(purpose)),
      },
    }),
  ]);
  return token;
}

/** Seconds left of the cooldown for this kind of email, or 0 */
async function cooldownLeft(userId: string, purpose: UserTokenPurpose) {
  const last = await prisma.userToken.findFirst({
    where: { userId, purpose },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true },
  });
  if (!last) return 0;
  const left = env.EMAIL_RESEND_COOLDOWN_SECONDS * 1000 - (Date.now() - last.createdAt.getTime());
  return left > 0 ? Math.ceil(left / 1000) : 0;
}

const usable = (u: { status: string; institution: { status: string } | null }) =>
  u.status === 'ACTIVE' &&
  !(
    u.institution &&
    (BLOCKED_INSTITUTION_STATUSES as readonly string[]).includes(u.institution.status)
  );

const userFor = (where: { id: string } | { email: string }) =>
  prisma.user.findUnique({
    where,
    select: {
      id: true,
      name: true,
      email: true,
      status: true,
      passwordHash: true,
      emailVerifiedAt: true,
      institution: { select: { status: true } },
    },
  });

export type SendOutcome = 'sent' | 'already_verified' | 'cooldown' | 'unavailable';

export async function sendVerificationEmail(
  userId: string,
): Promise<{ outcome: SendOutcome; retryAfter?: number }> {
  const user = await userFor({ id: userId });
  if (!user || !usable(user)) return { outcome: 'unavailable' };
  if (user.emailVerifiedAt) return { outcome: 'already_verified' };
  if (mailMode() === 'disabled') return { outcome: 'unavailable' };
  const wait = await cooldownLeft(user.id, 'VERIFY_EMAIL');
  if (wait > 0) return { outcome: 'cooldown', retryAfter: wait };
  const token = await issueToken(user, 'VERIFY_EMAIL');
  try {
    await sendMail({
      to: user.email,
      subject: 'Confirm your email address',
      text: [
        `Hello ${user.name},`,
        '',
        'Confirm that this email address belongs to you by opening the link below:',
        `${appBase()}/verify-email/${token}`,
        '',
        `The link works once and expires in ${env.EMAIL_VERIFY_TTL_HOURS} hours.`,
        'If you did not create a CertiChain account, ignore this message.',
      ].join('\n'),
    });
  } catch (err) {
    logger.error(
      { err: err instanceof Error ? err.message : 'unknown' },
      'Verification email failed',
    );
    return { outcome: 'unavailable' };
  }
  return { outcome: 'sent' };
}

/** Fire and forget: registration never waits for, or fails because of, email. Still tracked: it writes. */
export function queueVerificationEmail(userId: string) {
  void track(sendVerificationEmail(userId)).catch((err: unknown) =>
    logger.error(
      { err: err instanceof Error ? err.message : 'unknown' },
      'Verification email failed',
    ),
  );
}

export async function verifyEmail(token: string, req: Request) {
  const hash = sha256Hex(token);
  const now = new Date();
  // One conditional UPDATE decides: a token verifies at most once, and only while unexpired
  const claimed = await prisma.userToken.updateMany({
    where: { tokenHash: hash, purpose: 'VERIFY_EMAIL', usedAt: null, expiresAt: { gt: now } },
    data: { usedAt: now },
  });
  if (claimed.count !== 1) throw badRequest(INVALID, 'INVALID_TOKEN');
  const row = await prisma.userToken.findUniqueOrThrow({ where: { tokenHash: hash } });
  const user = await userFor({ id: row.userId });
  // The token proves control of the address it was sent to; void if the account moved to another
  if (!user || user.email !== row.email || !usable(user))
    throw badRequest(INVALID, 'INVALID_TOKEN');
  await prisma.$transaction(async (tx) => {
    await tx.user.updateMany({
      where: { id: user.id, emailVerifiedAt: null },
      data: { emailVerifiedAt: now },
    });
    await recordAudit(tx, {
      action: 'AUTH_EMAIL_VERIFIED',
      actorUserId: user.id,
      entityType: 'user',
      entityId: user.id,
      req,
    });
  });
}

/**
 * Starts a password reset. Always completes the same way for the caller (the route answers before
 * this runs) so it reveals nothing about which addresses have accounts. Wallet-only accounts have no
 * password: email alone must never create a new way in, so they only get a notice.
 */
export function requestPasswordReset(email: string, req: Request): Promise<void> {
  return track(runPasswordReset(email, req));
}

async function runPasswordReset(email: string, req: Request): Promise<void> {
  try {
    const user = await userFor({ email });
    if (!user || !usable(user) || mailMode() === 'disabled') return;
    if ((await cooldownLeft(user.id, 'RESET_PASSWORD')) > 0) return;
    if (user.passwordHash === null) {
      await sendMail({
        to: user.email,
        subject: 'Password reset request',
        text: [
          `Hello ${user.name},`,
          '',
          'Someone asked to reset the password for this address, but this account signs in with a wallet and has no password.',
          'Sign in with your wallet. Nothing was changed. If this was not you, you can ignore this message.',
        ].join('\n'),
      });
      return;
    }
    const token = await issueToken(user, 'RESET_PASSWORD');
    await recordAudit(prisma, {
      action: 'AUTH_PASSWORD_RESET_REQUESTED',
      actorUserId: user.id,
      entityType: 'user',
      entityId: user.id,
      req,
    });
    await sendMail({
      to: user.email,
      subject: 'Reset your password',
      text: [
        `Hello ${user.name},`,
        '',
        'Choose a new password by opening the link below:',
        `${appBase()}/reset-password/${token}`,
        '',
        `The link works once and expires in ${env.PASSWORD_RESET_TTL_MINUTES} minutes.`,
        'If you did not ask for this, ignore this message: your password has not changed.',
      ].join('\n'),
    });
  } catch (err) {
    logger.error(
      { err: err instanceof Error ? err.message : 'unknown' },
      'Password reset email failed',
    );
  }
}

export async function resetPassword(token: string, newPassword: string, req: Request) {
  const hash = sha256Hex(token);
  const now = new Date();
  const claimed = await prisma.userToken.updateMany({
    where: { tokenHash: hash, purpose: 'RESET_PASSWORD', usedAt: null, expiresAt: { gt: now } },
    data: { usedAt: now },
  });
  if (claimed.count !== 1) throw badRequest(INVALID, 'INVALID_TOKEN');
  const row = await prisma.userToken.findUniqueOrThrow({ where: { tokenHash: hash } });
  const user = await userFor({ id: row.userId });
  if (!user || user.email !== row.email || !usable(user) || user.passwordHash === null) {
    throw badRequest(INVALID, 'INVALID_TOKEN');
  }
  const passwordHash = await hashPassword(newPassword);
  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: user.id },
      data: {
        passwordHash,
        passwordChangedAt: now,
        failedLoginAttempts: 0,
        lockedUntil: null,
        // Following the emailed link proves control of the mailbox
        ...(user.emailVerifiedAt ? {} : { emailVerifiedAt: now }),
      },
    });
    // Every existing session ends, and no other reset link keeps working
    await revokeUserSessions(tx, user.id);
    await tx.userToken.updateMany({
      where: { userId: user.id, purpose: 'RESET_PASSWORD', usedAt: null },
      data: { usedAt: now },
    });
    await recordAudit(tx, {
      action: 'AUTH_PASSWORD_RESET',
      actorUserId: user.id,
      entityType: 'user',
      entityId: user.id,
      req,
    });
  });
  void sendMail({
    to: user.email,
    subject: 'Your password was changed',
    text: 'The password of your CertiChain account was just reset. If this was not you, contact your institution or support immediately.',
  }).catch(() => undefined);
}
