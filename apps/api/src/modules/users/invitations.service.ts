import { queueVerificationEmail } from '../auth/email.service';
import type { AcceptInvitationInput, CreateInvitationInput } from '@certichain/shared';
import type { Request } from 'express';
import { env } from '../../config/env';
import { prisma, type Db } from '../../db/prisma';
import type { Prisma } from '../../generated/prisma/client';
import { conflict, gone, notFound } from '../../lib/errors';
import { paginate } from '../../lib/http';
import { generateToken, hashPassword, sha256Hex } from '../../lib/security';
import { recordAudit } from '../audit/audit.service';
import { assertEmailAvailable } from '../auth/auth.service';
import { BLOCKED_INSTITUTION_STATUSES, createSession, type SessionAuth } from '../auth/session';
import { invitationSelect, invitationState, userSelect } from '../selects';

type InvitationStatusFilter = 'PENDING' | 'ACCEPTED' | 'REVOKED' | 'EXPIRED';

function statusWhere(status?: InvitationStatusFilter): Prisma.InvitationWhereInput {
  const now = new Date();
  switch (status) {
    case 'PENDING':
      return { acceptedAt: null, revokedAt: null, expiresAt: { gt: now } };
    case 'ACCEPTED':
      return { acceptedAt: { not: null } };
    case 'REVOKED':
      return { revokedAt: { not: null } };
    case 'EXPIRED':
      return { acceptedAt: null, revokedAt: null, expiresAt: { lte: now } };
    default:
      return {};
  }
}

const withState = <T extends { acceptedAt: Date | null; revokedAt: Date | null; expiresAt: Date }>(
  inv: T,
) => ({ ...inv, status: invitationState(inv) });

export const inviteUrl = (token: string) => `${env.APP_URL.replace(/\/$/, '')}/invite/${token}`;

export async function listInvitations(
  institutionId: string,
  query: { page: number; pageSize: number; status?: InvitationStatusFilter },
) {
  const where = { institutionId, ...statusWhere(query.status) };
  const [rows, total] = await Promise.all([
    prisma.invitation.findMany({
      where,
      select: invitationSelect,
      orderBy: { createdAt: 'desc' },
      ...paginate(query.page, query.pageSize),
    }),
    prisma.invitation.count({ where }),
  ]);
  return { data: rows.map(withState), page: query.page, pageSize: query.pageSize, total };
}

/** Creates an invitation. Any still-pending invitation for the same email is replaced. */
export async function createInvitation(input: CreateInvitationInput, req: Request) {
  const auth = req.auth!;
  const institutionId = auth.user.institutionId!;
  await assertEmailAvailable(input.email);

  const token = generateToken();
  const invitation = await prisma.$transaction(async (tx) => {
    await tx.invitation.updateMany({
      where: { institutionId, email: input.email, ...statusWhere('PENDING') },
      data: { revokedAt: new Date() },
    });
    const created = await tx.invitation.create({
      data: {
        institutionId,
        email: input.email,
        role: input.role,
        tokenHash: sha256Hex(token),
        invitedById: auth.user.id,
        expiresAt: new Date(Date.now() + env.INVITATION_TTL_HOURS * 3_600_000),
      },
      select: invitationSelect,
    });
    await recordAudit(tx, {
      action: 'USER_INVITED',
      actorUserId: auth.user.id,
      institutionId,
      entityType: 'invitation',
      entityId: created.id,
      metadata: { email: input.email, role: input.role },
      req,
    });
    return created;
  });

  return { invitation: withState(invitation), inviteUrl: inviteUrl(token) };
}

export async function revokeInvitation(id: string, req: Request) {
  const auth = req.auth!;
  const institutionId = auth.user.institutionId!;
  const invitation = await prisma.invitation.findFirst({ where: { id, institutionId } });
  if (!invitation) throw notFound('Invitation not found');
  if (invitationState(invitation) !== 'PENDING') {
    throw conflict('Only pending invitations can be revoked', 'INVITATION_NOT_PENDING');
  }

  return prisma.$transaction(async (tx) => {
    const updated = await tx.invitation.update({
      where: { id },
      data: { revokedAt: new Date() },
      select: invitationSelect,
    });
    await recordAudit(tx, {
      action: 'INVITATION_REVOKED',
      actorUserId: auth.user.id,
      institutionId,
      entityType: 'invitation',
      entityId: id,
      metadata: { email: invitation.email },
      req,
    });
    return withState(updated);
  });
}

export async function findUsableInvitation(token: string) {
  const invitation = await prisma.invitation.findUnique({
    where: { tokenHash: sha256Hex(token) },
    include: { institution: { select: { id: true, name: true, status: true } } },
  });
  if (!invitation) throw notFound('This invitation link is invalid');

  const state = invitationState(invitation);
  if (state === 'ACCEPTED') throw gone('This invitation has already been used', 'INVITATION_USED');
  if (state === 'REVOKED') throw gone('This invitation has been revoked', 'INVITATION_REVOKED');
  if (state === 'EXPIRED') throw gone('This invitation has expired', 'INVITATION_EXPIRED');
  if (BLOCKED_INSTITUTION_STATUSES.includes(invitation.institution.status)) {
    throw gone('This institution is no longer active', 'INSTITUTION_INACTIVE');
  }
  return invitation;
}

/** Public: details shown on the "accept invitation" page. */
export async function getInvitationByToken(token: string) {
  const inv = await findUsableInvitation(token);
  return {
    email: inv.email,
    role: inv.role,
    expiresAt: inv.expiresAt,
    institution: { name: inv.institution.name },
  };
}

export async function acceptInvitation(token: string, input: AcceptInvitationInput, req: Request) {
  const invitation = await findUsableInvitation(token);
  await assertEmailAvailable(invitation.email);
  const passwordHash = await hashPassword(input.password);
  return createInvitedUser(invitation, input.name, passwordHash, req, { method: 'PASSWORD' });
}

/**
 * Accepts an invitation and creates the invited user, shared by password and wallet sign-up.
 * The role always comes from the invitation, never from how the user proves their identity.
 * `passwordHash` is null for wallet-secured accounts; `withinTransaction` adds the caller's
 * records (e.g. the verified wallet) atomically.
 */
export async function createInvitedUser(
  invitation: Awaited<ReturnType<typeof findUsableInvitation>>,
  name: string,
  passwordHash: string | null,
  req: Request,
  sessionAuth: SessionAuth,
  withinTransaction?: (tx: Db, userId: string) => Promise<void>,
) {
  const result = await prisma.$transaction(async (tx) => {
    // Conditional update guards against the same link being accepted twice concurrently
    const claimed = await tx.invitation.updateMany({
      where: { id: invitation.id, acceptedAt: null, revokedAt: null },
      data: { acceptedAt: new Date() },
    });
    if (claimed.count !== 1) throw gone('This invitation has already been used', 'INVITATION_USED');

    const user = await tx.user.create({
      data: {
        institutionId: invitation.institutionId,
        name,
        email: invitation.email,
        passwordHash,
        role: invitation.role,
        lastLoginAt: new Date(),
      },
      select: userSelect,
    });
    await recordAudit(tx, {
      action: 'INVITATION_ACCEPTED',
      actorUserId: user.id,
      institutionId: invitation.institutionId,
      entityType: 'invitation',
      entityId: invitation.id,
      metadata: { role: invitation.role, method: sessionAuth.method },
      req,
    });
    await withinTransaction?.(tx, user.id);
    const sessionToken = await createSession(tx, user.id, req, sessionAuth);
    return { user, token: sessionToken };
  });
  queueVerificationEmail(result.user.id);
  return result;
}
