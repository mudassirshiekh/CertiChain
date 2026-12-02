import type { ClaimInvitationView, ClaimPreview } from '@certichain/shared';
import type { Request } from 'express';
import { env } from '../../config/env';
import { prisma } from '../../db/prisma';
import { conflict, forbidden, gone, notFound } from '../../lib/errors';
import { isUniqueViolation } from '../certificates/issuance';
import { generateToken, sha256Hex } from '../../lib/security';
import { recordAudit } from '../audit/audit.service';
import { BLOCKED_INSTITUTION_STATUSES } from '../auth/session';
import { getAuth, tenantId } from '../../middleware/auth';

/**
 * Claim invitations bind a recipient record to ONE student account. Neither a certificate ID nor a
 * matching email can do that on its own. Redeeming needs all of: the single-use, expiring,
 * high-entropy token an institution generated for that recipient (only its SHA-256 is stored); a
 * signed-in student; and a student account whose email equals the invited recipient email. The
 * state change is one conditional UPDATE, so a token can never be replayed or raced.
 */
const CLAIM_TTL_MS = 7 * 24 * 60 * 60 * 1000;

type Invite = {
  usedAt: Date | null;
  invalidatedAt: Date | null;
  expiresAt: Date;
};
const stateOf = (i: Invite, now = new Date()): ClaimInvitationView['state'] =>
  i.usedAt ? 'USED' : i.invalidatedAt ? 'INVALIDATED' : i.expiresAt <= now ? 'EXPIRED' : 'ACTIVE';

export function emailHint(email: string) {
  const [local = '', domain = ''] = email.split('@');
  return `${local.slice(0, 1)}***@${domain}`;
}

// ───────────────────────────── Institution side ─────────────────────────────

/** Creates a claim link for one of the institution's own recipients; older links stop working. */
export async function createClaimInvitation(recipientId: string, req: Request) {
  const institutionId = tenantId(req);
  const actorId = getAuth(req).user.id;
  const recipient = await prisma.recipient.findFirst({
    where: { id: recipientId, institutionId },
    select: { id: true, email: true, userId: true },
  });
  if (!recipient) throw notFound('Recipient not found');
  if (recipient.userId) {
    throw conflict('This recipient has already claimed their certificates', 'ALREADY_CLAIMED');
  }
  const token = generateToken();
  const now = new Date();
  const invitation = await prisma.$transaction(async (tx) => {
    await tx.claimInvitation.updateMany({
      where: { recipientId, usedAt: null, invalidatedAt: null },
      data: { invalidatedAt: now },
    });
    const created = await tx.claimInvitation.create({
      data: {
        institutionId,
        recipientId,
        tokenHash: sha256Hex(token),
        recipientEmail: recipient.email.toLowerCase(),
        createdById: actorId,
        expiresAt: new Date(now.getTime() + CLAIM_TTL_MS),
      },
    });
    await recordAudit(tx, {
      action: 'CLAIM_INVITATION_CREATED',
      actorUserId: actorId,
      institutionId,
      entityType: 'recipient',
      entityId: recipientId,
      metadata: { invitationId: created.id },
      req,
    });
    return created;
  });
  // The token is shown once, here; only its hash is stored
  return {
    id: invitation.id,
    token,
    url: `${env.APP_URL.replace(/\/$/, '')}/claim/${token}`,
    expiresAt: invitation.expiresAt.toISOString(),
  };
}

export async function listClaimInvitations(recipientId: string, req: Request) {
  const institutionId = tenantId(req);
  const recipient = await prisma.recipient.findFirst({
    where: { id: recipientId, institutionId },
    select: { id: true, userId: true, claimedAt: true },
  });
  if (!recipient) throw notFound('Recipient not found');
  const rows = await prisma.claimInvitation.findMany({
    where: { recipientId, institutionId },
    orderBy: { createdAt: 'desc' },
    take: 10,
  });
  return {
    claimed: recipient.userId !== null,
    claimedAt: recipient.claimedAt?.toISOString() ?? null,
    invitations: rows.map((r): ClaimInvitationView => ({
      id: r.id,
      state: stateOf(r),
      expiresAt: r.expiresAt.toISOString(),
      createdAt: r.createdAt.toISOString(),
    })),
  };
}

export async function invalidateClaimInvitation(id: string, req: Request) {
  const institutionId = tenantId(req);
  const { count } = await prisma.claimInvitation.updateMany({
    where: { id, institutionId, usedAt: null, invalidatedAt: null },
    data: { invalidatedAt: new Date() },
  });
  if (count === 0) {
    const exists = await prisma.claimInvitation.findFirst({ where: { id, institutionId } });
    if (!exists) throw notFound('Claim invitation not found');
    throw conflict('This claim invitation is no longer active', 'CLAIM_NOT_ACTIVE');
  }
  await recordAudit(prisma, {
    action: 'CLAIM_INVITATION_INVALIDATED',
    actorUserId: getAuth(req).user.id,
    institutionId,
    entityType: 'claim_invitation',
    entityId: id,
    req,
  });
}

// ─────────────────────────────── Student side ───────────────────────────────

async function findUsable(token: string) {
  const invitation = await prisma.claimInvitation.findUnique({
    where: { tokenHash: sha256Hex(token) },
    include: {
      recipient: {
        select: { id: true, userId: true, institution: { select: { name: true, status: true } } },
      },
    },
  });
  if (!invitation) throw notFound('This claim link is not valid');
  const state = stateOf(invitation);
  if (state === 'USED') throw gone('This claim link has already been used', 'CLAIM_USED');
  if (state === 'INVALIDATED') {
    throw gone('This claim link was cancelled by the institution', 'CLAIM_INVALIDATED');
  }
  if (state === 'EXPIRED') throw gone('This claim link has expired', 'CLAIM_EXPIRED');
  if (BLOCKED_INSTITUTION_STATUSES.includes(invitation.recipient.institution.status)) {
    throw gone('This institution is no longer active', 'INSTITUTION_INACTIVE');
  }
  return invitation;
}

/** Public: what the claim page may say to whoever holds the link (no personal details). */
export async function previewClaim(token: string): Promise<ClaimPreview> {
  const inv = await findUsable(token);
  return {
    institutionName: inv.recipient.institution.name,
    expiresAt: inv.expiresAt.toISOString(),
    emailHint: emailHint(inv.recipientEmail),
  };
}

/** Binds the invited recipient to the signed-in student. */
export async function redeemClaim(token: string, req: Request) {
  const { user } = getAuth(req);
  const inv = await findUsable(token);
  if (user.email.toLowerCase() !== inv.recipientEmail) {
    await recordAudit(prisma, {
      action: 'CLAIM_REJECTED',
      actorUserId: user.id,
      institutionId: inv.institutionId,
      entityType: 'claim_invitation',
      entityId: inv.id,
      metadata: { reason: 'EMAIL_MISMATCH' },
      req,
    });
    throw forbidden(
      `This claim link was issued to ${emailHint(inv.recipientEmail)}. Sign in with a student account that uses that email address.`,
      'CLAIM_EMAIL_MISMATCH',
    );
  }
  // Typing an address at sign-up proves nothing: only a confirmed mailbox may take ownership
  const account = await prisma.user.findUniqueOrThrow({
    where: { id: user.id },
    select: { emailVerifiedAt: true },
  });
  if (!account.emailVerifiedAt) {
    throw forbidden(
      'Confirm your email address first. We sent you a confirmation link; open it, then use this claim link again.',
      'EMAIL_NOT_VERIFIED',
    );
  }
  const now = new Date();
  try {
    await redeem(inv, user.id, now, req);
  } catch (err) {
    // A student has one record per institution (partial unique index)
    if (isUniqueViolation(err)) {
      throw conflict(
        'Your account already holds certificates from this institution.',
        'ALREADY_CLAIMED_HERE',
      );
    }
    throw err;
  }
  const certificates = await prisma.certificate.count({
    where: { recipientId: inv.recipientId, institutionId: inv.institutionId },
  });
  return { institutionName: inv.recipient.institution.name, certificates };
}

async function redeem(
  inv: Awaited<ReturnType<typeof findUsable>>,
  userId: string,
  now: Date,
  req: Request,
) {
  await prisma.$transaction(async (tx) => {
    // One conditional update: only an unused, uncancelled, unexpired link can ever win
    const used = await tx.claimInvitation.updateMany({
      where: {
        id: inv.id,
        usedAt: null,
        invalidatedAt: null,
        expiresAt: { gt: now },
      },
      data: { usedAt: now, usedById: userId },
    });
    if (used.count !== 1) throw gone('This claim link has already been used', 'CLAIM_USED');
    const bound = await tx.recipient.updateMany({
      where: { id: inv.recipientId, institutionId: inv.institutionId, userId: null },
      data: { userId, claimedAt: now },
    });
    if (bound.count !== 1) {
      throw conflict('These certificates were already claimed', 'ALREADY_CLAIMED');
    }
    await recordAudit(tx, {
      action: 'CLAIM_REDEEMED',
      actorUserId: userId,
      institutionId: inv.institutionId,
      entityType: 'recipient',
      entityId: inv.recipientId,
      metadata: { invitationId: inv.id },
      req,
    });
  });
}
