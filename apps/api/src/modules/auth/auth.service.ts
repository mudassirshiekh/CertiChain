import { queueVerificationEmail } from './email.service';
import type {
  ChangePasswordInput,
  LoginInput,
  RegisterInput,
  SetPasswordInput,
  StudentRegisterInput,
} from '@certichain/shared';
import { id as keccakUtf8 } from 'ethers';
import type { Request } from 'express';
import { randomUUID } from 'node:crypto';
import { registryTargetForNewInstitution } from '../../blockchain/registries';
import { env } from '../../config/env';
import { prisma, type Db } from '../../db/prisma';
import { badRequest, conflict, forbidden, HttpError, unauthorized } from '../../lib/errors';
import type { InstitutionStatus } from '../../generated/prisma/enums';
import { getDummyPasswordHash, hashPassword, verifyPassword } from '../../lib/security';
import { slugify, withRandomSuffix } from '../../lib/slug';
import { recordAudit } from '../audit/audit.service';
import { institutionSelect, userSelect } from '../selects';
import {
  BLOCKED_INSTITUTION_STATUSES,
  createSession,
  isRecentlyAuthenticated,
  revokeUserSessions,
  type SessionAuth,
} from './session';

const invalidCredentials = () => unauthorized('Invalid email or password', 'INVALID_CREDENTIALS');

export async function assertEmailAvailable(email: string) {
  const existing = await prisma.user.findUnique({ where: { email }, select: { id: true } });
  if (existing) throw conflict('An account with this email already exists', 'EMAIL_IN_USE');
}

/** Demo institutions cannot take the name of a real one (ignoring case, spaces and punctuation). */
async function assertNameNotReserved(name: string) {
  const key = name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT id FROM institutions
    WHERE is_demo = false
      AND regexp_replace(lower(name), '[^[:alnum:]]', '', 'g') = ${key}
    LIMIT 1`;
  if (rows.length > 0) {
    throw conflict(
      'This name is used by a verified institution. Choose a different name for the demo account.',
      'DEMO_NAME_RESERVED',
    );
  }
}

async function uniqueSlug(name: string) {
  const base = slugify(name);
  if (!(await prisma.institution.findUnique({ where: { slug: base }, select: { id: true } }))) {
    return base;
  }
  for (let i = 0; i < 5; i++) {
    const candidate = withRandomSuffix(base);
    const taken = await prisma.institution.findUnique({
      where: { slug: candidate },
      select: { id: true },
    });
    if (!taken) return candidate;
  }
  throw new Error('Could not generate a unique institution slug');
}

export interface NewInstitutionAccount {
  institution: RegisterInput['institution'];
  admin: { name: string; email: string };
}

/**
 * Self-service sign-up core, shared by password and wallet registration so both follow the same
 * onboarding policy: a PENDING institution (no issuing until a platform admin approves it) and its
 * first INSTITUTION_ADMIN. The password hash is null for wallet-secured accounts, and
 * withinTransaction lets the caller add its own records (e.g. the verified wallet) atomically.
 */
export async function createInstitutionAccount(
  input: NewInstitutionAccount,
  passwordHash: string | null,
  req: Request,
  sessionAuth: SessionAuth,
  withinTransaction?: (tx: Db, userId: string, institutionId: string) => Promise<void>,
) {
  await assertEmailAvailable(input.admin.email);
  const demo = env.DEMO_MODE_ENABLED;
  // A sandbox institution must never pass as a verified one
  if (demo) await assertNameNotReserved(input.institution.name);
  const slug = await uniqueSlug(input.institution.name);
  const institutionId = randomUUID();

  const result = await prisma.$transaction(async (tx) => {
    const institution = await tx.institution.create({
      data: {
        id: institutionId,
        name: input.institution.name,
        slug,
        contactEmail: input.institution.contactEmail,
        website: input.institution.website ?? null,
        onchainIssuerId: keccakUtf8(institutionId),
        // Demo Mode only: auto-approved sandbox. Production registrations stay PENDING.
        ...(demo && { isDemo: true, status: 'APPROVED' as const, approvedAt: new Date() }),
        // Fixed for life: where this institution's certificates are anchored
        registryTarget: registryTargetForNewInstitution(demo),
      },
      select: institutionSelect,
    });
    const user = await tx.user.create({
      data: {
        institutionId,
        name: input.admin.name,
        email: input.admin.email,
        passwordHash,
        role: 'INSTITUTION_ADMIN',
        lastLoginAt: new Date(),
      },
      select: userSelect,
    });
    await recordAudit(tx, {
      action: 'INSTITUTION_REGISTERED',
      actorUserId: user.id,
      institutionId,
      entityType: 'institution',
      entityId: institutionId,
      metadata: { name: institution.name, slug, method: sessionAuth.method, demo },
      req,
    });
    if (demo) {
      await recordAudit(tx, {
        action: 'INSTITUTION_DEMO_APPROVED',
        actorUserId: user.id,
        institutionId,
        entityType: 'institution',
        entityId: institutionId,
        metadata: { automatic: true },
        req,
      });
    }
    await withinTransaction?.(tx, user.id, institutionId);
    const token = await createSession(tx, user.id, req, sessionAuth);
    return { user, institution, token };
  });
  queueVerificationEmail(result.user.id);
  return result;
}

/**
 * Student sign-up: a personal account with no institution and no administrative rights. Owning
 * certificates is only ever granted later, by redeeming a claim invitation.
 */
export async function createStudentAccount(
  input: { name: string; email: string },
  passwordHash: string | null,
  req: Request,
  sessionAuth: SessionAuth,
  withinTransaction?: (tx: Db, userId: string) => Promise<void>,
) {
  await assertEmailAvailable(input.email);
  const result = await prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        institutionId: null,
        name: input.name,
        email: input.email,
        passwordHash,
        role: 'STUDENT',
        lastLoginAt: new Date(),
      },
      select: userSelect,
    });
    await recordAudit(tx, {
      action: 'STUDENT_REGISTERED',
      actorUserId: user.id,
      entityType: 'user',
      entityId: user.id,
      metadata: { method: sessionAuth.method },
      req,
    });
    await withinTransaction?.(tx, user.id);
    const token = await createSession(tx, user.id, req, sessionAuth);
    return { user, token };
  });
  queueVerificationEmail(result.user.id);
  return result;
}

export async function registerStudent(input: StudentRegisterInput, req: Request) {
  await assertEmailAvailable(input.email);
  const passwordHash = await hashPassword(input.password);
  return createStudentAccount(input, passwordHash, req, { method: 'PASSWORD' });
}

/** Self-service sign-up with email and password. */
export async function registerInstitution(input: RegisterInput, req: Request) {
  await assertEmailAvailable(input.admin.email);
  const passwordHash = await hashPassword(input.admin.password);
  return createInstitutionAccount(input, passwordHash, req, { method: 'PASSWORD' });
}

/** Disabled users and users of suspended/rejected institutions may not sign in by any method. */
export function assertAccountUsable(user: {
  status: string;
  institution: { status: InstitutionStatus } | null;
}) {
  if (user.status !== 'ACTIVE') {
    throw forbidden(
      'This account has been disabled. Contact your administrator.',
      'ACCOUNT_DISABLED',
    );
  }
  if (user.institution && BLOCKED_INSTITUTION_STATUSES.includes(user.institution.status)) {
    throw forbidden(
      user.institution.status === 'SUSPENDED'
        ? 'Your institution has been suspended. Contact CertiChain support.'
        : 'Your institution registration was not approved.',
      `INSTITUTION_${user.institution.status}`,
    );
  }
}

export async function login(input: LoginInput, req: Request) {
  const user = await prisma.user.findUnique({
    where: { email: input.email },
    include: { institution: { select: { status: true } } },
  });

  if (!user) {
    await verifyPassword(input.password, await getDummyPasswordHash()); // constant-ish timing
    await recordAudit(prisma, {
      action: 'AUTH_LOGIN_FAILED',
      metadata: { reason: 'UNKNOWN_EMAIL' },
      req,
    });
    throw invalidCredentials();
  }

  const audit = { actorUserId: user.id, institutionId: user.institutionId, req };

  if (user.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
    const minutes = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60_000);
    throw new HttpError(
      429,
      'ACCOUNT_LOCKED',
      `Too many failed attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`,
    );
  }

  if (user.passwordHash === null) {
    // Wallet-only account: there is no password to fall back to. Same timing and response as a
    // wrong password, so this does not reveal how the account signs in.
    await verifyPassword(input.password, await getDummyPasswordHash());
    await recordAudit(prisma, {
      ...audit,
      action: 'AUTH_LOGIN_FAILED',
      metadata: { reason: 'NO_PASSWORD' },
    });
    throw invalidCredentials();
  }

  if (!(await verifyPassword(input.password, user.passwordHash))) {
    const updated = await prisma.user.update({
      where: { id: user.id },
      data: { failedLoginAttempts: { increment: 1 } },
      select: { failedLoginAttempts: true },
    });
    await recordAudit(prisma, {
      ...audit,
      action: 'AUTH_LOGIN_FAILED',
      metadata: { reason: 'WRONG_PASSWORD' },
    });
    if (updated.failedLoginAttempts >= env.LOGIN_MAX_FAILED_ATTEMPTS) {
      await prisma.user.update({
        where: { id: user.id },
        data: {
          failedLoginAttempts: 0,
          lockedUntil: new Date(Date.now() + env.LOGIN_LOCKOUT_MINUTES * 60_000),
        },
      });
      await recordAudit(prisma, {
        ...audit,
        action: 'AUTH_ACCOUNT_LOCKED',
        metadata: { minutes: env.LOGIN_LOCKOUT_MINUTES },
      });
    }
    throw invalidCredentials();
  }

  assertAccountUsable(user);

  // Session fixation defence: discard any session the browser already had
  if (req.auth) await prisma.session.deleteMany({ where: { id: req.auth.sessionId } });

  await prisma.user.update({
    where: { id: user.id },
    data: { failedLoginAttempts: 0, lockedUntil: null, lastLoginAt: new Date() },
  });
  const token = await createSession(prisma, user.id, req);
  await recordAudit(prisma, { ...audit, action: 'AUTH_LOGIN_SUCCEEDED' });
  return { token, ...(await getMe(user.id)) };
}

export async function logout(req: Request) {
  if (!req.auth) return;
  await prisma.session.deleteMany({ where: { id: req.auth.sessionId } });
  await recordAudit(prisma, {
    action: 'AUTH_LOGOUT',
    actorUserId: req.auth.user.id,
    institutionId: req.auth.user.institutionId,
    req,
  });
}

export async function getMe(userId: string) {
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: {
      ...userSelect,
      institution: { select: institutionSelect },
      passwordHash: true,
      _count: { select: { wallets: true } },
    },
  });
  const { institution, passwordHash, _count, emailVerifiedAt, ...rest } = user;
  return {
    user: { ...rest, emailVerified: emailVerifiedAt !== null, emailVerifiedAt },
    institution,
    authMethods: { password: passwordHash !== null, wallets: _count.wallets },
  };
}

export async function changePassword(input: ChangePasswordInput, req: Request) {
  const auth = req.auth!;
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: auth.user.id },
    select: { passwordHash: true },
  });
  if (user.passwordHash === null) {
    throw conflict('This account has no password yet. Set one instead.', 'NO_PASSWORD');
  }
  if (!(await verifyPassword(input.currentPassword, user.passwordHash))) {
    throw badRequest('Current password is incorrect', 'VALIDATION_ERROR', [
      { path: 'currentPassword', message: 'Current password is incorrect' },
    ]);
  }
  const passwordHash = await hashPassword(input.newPassword);

  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: auth.user.id },
      data: { passwordHash, passwordChangedAt: new Date() },
    });
    await revokeUserSessions(tx, auth.user.id, auth.sessionId);
    await recordAudit(tx, {
      action: 'AUTH_PASSWORD_CHANGED',
      actorUserId: auth.user.id,
      institutionId: auth.user.institutionId,
      entityType: 'user',
      entityId: auth.user.id,
      req,
    });
  });
}

/** Recent sign-in required for sensitive sign-in method changes (step-up). */
export function assertRecentAuthentication(req: Request) {
  if (!isRecentlyAuthenticated(req.auth!)) {
    throw forbidden(
      `For your security, sign in again (within the last ${env.RECENT_AUTH_MINUTES} minutes) to change how you sign in.`,
      'RECENT_AUTH_REQUIRED',
    );
  }
}

/** Adds a first password to a wallet-only account. Requires a recent sign-in. */
export async function setPassword(input: SetPasswordInput, req: Request) {
  const auth = req.auth!;
  assertRecentAuthentication(req);
  const passwordHash = await hashPassword(input.newPassword);
  await prisma.$transaction(async (tx) => {
    // Conditional update: never overwrites an existing password (use change-password for that)
    const { count } = await tx.user.updateMany({
      where: { id: auth.user.id, passwordHash: null },
      data: { passwordHash, passwordChangedAt: new Date() },
    });
    if (count !== 1) {
      throw conflict(
        'This account already has a password. Change it instead.',
        'PASSWORD_ALREADY_SET',
      );
    }
    await revokeUserSessions(tx, auth.user.id, auth.sessionId);
    await recordAudit(tx, {
      action: 'AUTH_PASSWORD_SET',
      actorUserId: auth.user.id,
      institutionId: auth.user.institutionId,
      entityType: 'user',
      entityId: auth.user.id,
      req,
    });
  });
}
