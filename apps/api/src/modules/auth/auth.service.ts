import type { ChangePasswordInput, LoginInput, RegisterInput } from '@certichain/shared';
import { id as keccakUtf8 } from 'ethers';
import type { Request } from 'express';
import { randomUUID } from 'node:crypto';
import { env } from '../../config/env';
import { prisma } from '../../db/prisma';
import { badRequest, conflict, forbidden, HttpError, unauthorized } from '../../lib/errors';
import { getDummyPasswordHash, hashPassword, verifyPassword } from '../../lib/security';
import { slugify, withRandomSuffix } from '../../lib/slug';
import { recordAudit } from '../audit/audit.service';
import { institutionSelect, userSelect } from '../selects';
import { BLOCKED_INSTITUTION_STATUSES, createSession, revokeUserSessions } from './session';

const invalidCredentials = () => unauthorized('Invalid email or password', 'INVALID_CREDENTIALS');

export async function assertEmailAvailable(email: string) {
  const existing = await prisma.user.findUnique({ where: { email }, select: { id: true } });
  if (existing) throw conflict('An account with this email already exists', 'EMAIL_IN_USE');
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

/** Self-service sign-up: creates a PENDING institution and its first INSTITUTION_ADMIN. */
export async function registerInstitution(input: RegisterInput, req: Request) {
  await assertEmailAvailable(input.admin.email);
  const passwordHash = await hashPassword(input.admin.password);
  const slug = await uniqueSlug(input.institution.name);
  const institutionId = randomUUID();

  return prisma.$transaction(async (tx) => {
    const institution = await tx.institution.create({
      data: {
        id: institutionId,
        name: input.institution.name,
        slug,
        contactEmail: input.institution.contactEmail,
        website: input.institution.website ?? null,
        onchainIssuerId: keccakUtf8(institutionId),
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
      metadata: { name: institution.name, slug },
      req,
    });
    const token = await createSession(tx, user.id, req);
    return { user, institution, token };
  });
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
    select: { ...userSelect, institution: { select: institutionSelect } },
  });
  const { institution, ...rest } = user;
  return { user: rest, institution };
}

export async function changePassword(input: ChangePasswordInput, req: Request) {
  const auth = req.auth!;
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: auth.user.id },
    select: { passwordHash: true },
  });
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
