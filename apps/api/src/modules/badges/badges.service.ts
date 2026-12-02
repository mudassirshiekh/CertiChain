import {
  BADGE_EVIDENCE_NOTE,
  BADGE_LIMITS,
  maskName,
  type BadgeAwardState,
  type BadgeAwardView,
  type BadgeDefinitionView,
  type LinkedCertificateEvidence,
  type PublicBadge,
  type StudentBadge,
} from '@certichain/shared';
import type {
  awardBadgeSchema,
  createBadgeSchema,
  revokeBadgeAwardSchema,
  updateBadgeSchema,
} from '@certichain/shared';
import type { Request } from 'express';
import type { z } from 'zod';
import { prisma } from '../../db/prisma';
import { Prisma } from '../../generated/prisma/client';
import { badRequest, conflict, notFound } from '../../lib/errors';
import { generateBadgeCode } from '../../lib/ids';
import { readImageInfo } from '../../lib/imageSize';
import { getAuth, tenantId } from '../../middleware/auth';
import { recordAudit } from '../audit/audit.service';
import { standingOf } from '../institutions/profile.service';

type Snapshot = {
  name: string;
  description: string;
  category: string;
  criteria: string;
  style: string;
  icon: string;
  color: string;
  imageAssetId: string | null;
};

const staffImageUrl = (id: string | null) => (id ? `/api/badges/images/${id}` : null);

function presentDefinition(
  b: Prisma.BadgeDefinitionGetPayload<{ include: { _count: { select: { awards: true } } } }>,
): BadgeDefinitionView {
  return {
    id: b.id,
    name: b.name,
    description: b.description,
    category: b.category,
    criteria: b.criteria,
    style: b.style as BadgeDefinitionView['style'],
    icon: b.icon as BadgeDefinitionView['icon'],
    color: b.color,
    imageAssetId: b.imageAssetId,
    imageUrl: staffImageUrl(b.imageAssetId),
    validityDays: b.validityDays,
    status: b.status,
    awardCount: b._count.awards,
    createdAt: b.createdAt.toISOString(),
  };
}

async function requireOwnImage(institutionId: string, assetId: string | null | undefined) {
  if (!assetId) return;
  const asset = await prisma.templateAsset.findFirst({
    where: { id: assetId, institutionId, kind: 'BADGE' },
    select: { id: true },
  });
  if (!asset) throw badRequest('That badge image was not found', 'BADGE_IMAGE_INVALID');
}

// ── Definitions ──

export async function listBadges(institutionId: string) {
  const rows = await prisma.badgeDefinition.findMany({
    where: { institutionId },
    orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
    include: { _count: { select: { awards: true } } },
  });
  return rows.map(presentDefinition);
}

export async function getBadge(institutionId: string, id: string) {
  const row = await prisma.badgeDefinition.findFirst({
    where: { id, institutionId },
    include: { _count: { select: { awards: true } } },
  });
  if (!row) throw notFound('Badge not found');
  return presentDefinition(row);
}

export async function createBadge(body: z.output<typeof createBadgeSchema>, req: Request) {
  const { user } = getAuth(req);
  const institutionId = tenantId(req);
  await requireOwnImage(institutionId, body.imageAssetId);
  const count = await prisma.badgeDefinition.count({ where: { institutionId } });
  if (count >= BADGE_LIMITS.maxBadgesPerInstitution) {
    throw conflict(
      `You can keep at most ${BADGE_LIMITS.maxBadgesPerInstitution} badges. Archive ones you no longer use.`,
      'BADGE_LIMIT',
    );
  }
  try {
    const row = await prisma.$transaction(async (tx) => {
      const created = await tx.badgeDefinition.create({
        data: { ...body, institutionId, createdById: user.id },
        include: { _count: { select: { awards: true } } },
      });
      await recordAudit(tx, {
        action: 'BADGE_CREATED',
        actorUserId: user.id,
        institutionId,
        entityType: 'badge',
        entityId: created.id,
        metadata: { name: created.name },
        req,
      });
      return created;
    });
    return presentDefinition(row);
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
      throw conflict('You already have a badge with this name', 'BADGE_NAME_TAKEN');
    }
    throw e;
  }
}

export async function updateBadge(
  id: string,
  body: z.output<typeof updateBadgeSchema>,
  req: Request,
) {
  const { user } = getAuth(req);
  const institutionId = tenantId(req);
  const existing = await prisma.badgeDefinition.findFirst({ where: { id, institutionId } });
  if (!existing) throw notFound('Badge not found');
  if (body.imageAssetId !== undefined) await requireOwnImage(institutionId, body.imageAssetId);
  try {
    const row = await prisma.$transaction(async (tx) => {
      const updated = await tx.badgeDefinition.update({
        where: { id },
        data: body,
        include: { _count: { select: { awards: true } } },
      });
      await recordAudit(tx, {
        action: 'BADGE_UPDATED',
        actorUserId: user.id,
        institutionId,
        entityType: 'badge',
        entityId: id,
        metadata: { fields: Object.keys(body) },
        req,
      });
      return updated;
    });
    return presentDefinition(row);
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
      throw conflict('You already have a badge with this name', 'BADGE_NAME_TAKEN');
    }
    throw e;
  }
}

export async function uploadBadgeImage(body: unknown, req: Request) {
  const institutionId = tenantId(req);
  if (!Buffer.isBuffer(body) || body.length === 0) throw badRequest('Upload a PNG or JPEG image');
  if (body.length > BADGE_LIMITS.maxImageBytes) {
    throw badRequest(`Badge images must be ${BADGE_LIMITS.maxImageBytes / 1024} KB or smaller`);
  }
  const info = readImageInfo(body);
  if (!info) throw badRequest('Only PNG and JPEG images can be used');
  const { width, height } = info;
  if (
    Math.min(width, height) < BADGE_LIMITS.minImageSide ||
    Math.max(width, height) > BADGE_LIMITS.maxImageSide
  ) {
    throw badRequest(
      `Use an image between ${BADGE_LIMITS.minImageSide} and ${BADGE_LIMITS.maxImageSide} px on each side.`,
    );
  }
  if (Math.abs(width - height) / Math.max(width, height) > 0.1) {
    throw badRequest('Badge images must be square so they sit cleanly inside the badge.');
  }
  const count = await prisma.templateAsset.count({ where: { institutionId, kind: 'BADGE' } });
  if (count >= BADGE_LIMITS.maxBadgesPerInstitution * 2) {
    throw conflict('Too many badge images. Archive unused badges first.', 'ASSET_LIMIT');
  }
  const asset = await prisma.templateAsset.create({
    data: {
      institutionId,
      mimeType: info.mime,
      content: new Uint8Array(body),
      sizeBytes: body.length,
      kind: 'BADGE',
      width,
      height,
    },
    select: { id: true },
  });
  return { id: asset.id, url: staffImageUrl(asset.id)! };
}

export async function getBadgeImage(institutionId: string, id: string) {
  const asset = await prisma.templateAsset.findFirst({
    where: { id, institutionId, kind: 'BADGE' },
    select: { mimeType: true, content: true },
  });
  if (!asset) throw notFound('Image not found');
  return { mime: asset.mimeType, bytes: Buffer.from(asset.content) };
}

// ── Awards ──

const awardInclude = {
  recipient: { select: { id: true, fullName: true, email: true } },
  certificate: { select: { code: true, status: true } },
} satisfies Prisma.BadgeAwardInclude;
type AwardRow = Prisma.BadgeAwardGetPayload<{ include: typeof awardInclude }>;

/** One rule for every reader: revoked > linked certificate revoked > expired > active */
export function awardState(
  a: { status: 'ACTIVE' | 'REVOKED'; expiresAt: Date | null },
  certStatus: string | null,
  now = new Date(),
): { state: BadgeAwardState; reason: string | null } {
  if (a.status === 'REVOKED')
    return { state: 'revoked', reason: 'Revoked by the issuing institution' };
  if (certStatus === 'REVOKED') {
    return { state: 'revoked', reason: 'The certificate this badge is linked to was revoked' };
  }
  if (a.expiresAt && a.expiresAt <= now)
    return { state: 'expired', reason: 'This badge has expired' };
  return { state: 'active', reason: null };
}

function presentAward(a: AwardRow): BadgeAwardView {
  const { state } = awardState(a, a.certificate?.status ?? null);
  return {
    id: a.id,
    verifyId: a.verifyId,
    recipientId: a.recipientId,
    recipientName: a.recipient.fullName,
    recipientEmail: a.recipient.email,
    certificateId: a.certificateId,
    certificateCode: a.certificate?.code ?? null,
    state,
    awardedAt: a.awardedAt.toISOString(),
    expiresAt: a.expiresAt?.toISOString() ?? null,
    revokedAt: a.revokedAt?.toISOString() ?? null,
    revocationReason: a.revocationReason,
  };
}

export async function listAwards(institutionId: string, badgeId: string) {
  const badge = await prisma.badgeDefinition.findFirst({
    where: { id: badgeId, institutionId },
    select: { id: true },
  });
  if (!badge) throw notFound('Badge not found');
  const rows = await prisma.badgeAward.findMany({
    where: { badgeId, institutionId },
    orderBy: { awardedAt: 'desc' },
    take: 500,
    include: awardInclude,
  });
  return rows.map(presentAward);
}

export async function awardBadge(
  id: string,
  body: z.output<typeof awardBadgeSchema>,
  req: Request,
) {
  const { user } = getAuth(req);
  const institutionId = tenantId(req);
  const badge = await prisma.badgeDefinition.findFirst({ where: { id, institutionId } });
  if (!badge) throw notFound('Badge not found');
  if (badge.status !== 'ACTIVE')
    throw conflict('Archived badges cannot be awarded', 'BADGE_ARCHIVED');
  const ids = [...new Set(body.recipientIds)];
  if (body.certificateId && ids.length !== 1) {
    throw badRequest('Link a certificate only when awarding to one recipient');
  }

  const recipients = await prisma.recipient.findMany({
    where: { id: { in: ids }, institutionId },
    select: { id: true },
  });
  const found = new Set(recipients.map((r) => r.id));
  if (found.size !== ids.length)
    throw badRequest('Some recipients were not found', 'RECIPIENT_INVALID');

  if (body.certificateId) {
    const cert = await prisma.certificate.findFirst({
      where: { id: body.certificateId, institutionId, recipientId: ids[0]! },
      select: { status: true, expiryDate: true },
    });
    if (!cert)
      throw badRequest('That certificate does not belong to this recipient', 'CERT_INVALID');
    if (cert.status !== 'ISSUED') {
      throw conflict('Only an issued certificate can back a badge', 'CERT_NOT_ISSUED');
    }
  }

  const snapshot: Snapshot = {
    name: badge.name,
    description: badge.description,
    category: badge.category,
    criteria: badge.criteria,
    style: badge.style,
    icon: badge.icon,
    color: badge.color,
    imageAssetId: badge.imageAssetId,
  };
  const now = new Date();
  const expiresAt = badge.validityDays
    ? new Date(now.getTime() + badge.validityDays * 86_400_000)
    : null;

  const awarded: AwardRow[] = [];
  const skipped: { recipientId: string; reason: string }[] = [];
  for (const recipientId of ids) {
    try {
      awarded.push(
        await prisma.$transaction(async (tx) => {
          const row = await tx.badgeAward.create({
            data: {
              verifyId: generateBadgeCode(),
              badgeId: badge.id,
              institutionId,
              recipientId,
              certificateId: body.certificateId ?? null,
              snapshot,
              awardedById: user.id,
              awardedAt: now,
              expiresAt,
            },
            include: awardInclude,
          });
          await recordAudit(tx, {
            action: 'BADGE_AWARDED',
            actorUserId: user.id,
            institutionId,
            entityType: 'badge_award',
            entityId: row.id,
            metadata: { badgeId: badge.id, verifyId: row.verifyId },
            req,
          });
          return row;
        }),
      );
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        skipped.push({ recipientId, reason: 'ALREADY_AWARDED' });
      } else throw e;
    }
  }
  return { awarded: awarded.map(presentAward), skipped };
}

export async function revokeAward(
  awardId: string,
  body: z.output<typeof revokeBadgeAwardSchema>,
  req: Request,
) {
  const { user } = getAuth(req);
  const institutionId = tenantId(req);
  const res = await prisma.$transaction(async (tx) => {
    // One conditional UPDATE: only an active award of this institution can be revoked, once
    const { count } = await tx.badgeAward.updateMany({
      where: { id: awardId, institutionId, status: 'ACTIVE' },
      data: {
        status: 'REVOKED',
        revokedAt: new Date(),
        revokedById: user.id,
        revocationReason: body.reason,
        shareConsentAt: null,
      },
    });
    if (count === 0) return null;
    await recordAudit(tx, {
      action: 'BADGE_REVOKED',
      actorUserId: user.id,
      institutionId,
      entityType: 'badge_award',
      entityId: awardId,
      req,
    });
    return tx.badgeAward.findUniqueOrThrow({ where: { id: awardId }, include: awardInclude });
  });
  if (!res) {
    const exists = await prisma.badgeAward.findFirst({ where: { id: awardId, institutionId } });
    if (!exists) throw notFound('Badge award not found');
    throw conflict('This badge was already revoked', 'ALREADY_REVOKED');
  }
  return presentAward(res);
}

// ── Public + student views ──

const publicInclude = {
  institution: {
    select: {
      name: true,
      slug: true,
      isDemo: true,
      status: true,
      onchainSuspended: true,
      publicProfileEnabled: true,
    },
  },
  recipient: { select: { fullName: true } },
  certificate: {
    select: {
      code: true,
      title: true,
      status: true,
      expiryDate: true,
      chainId: true,
      contractAddress: true,
      txHash: true,
      blockNumber: true,
      anchoredAt: true,
    },
  },
} satisfies Prisma.BadgeAwardInclude;
type PublicRow = Prisma.BadgeAwardGetPayload<{ include: typeof publicInclude }>;

function evidence(c: PublicRow['certificate']): LinkedCertificateEvidence | null {
  if (!c) return null;
  return {
    code: c.code,
    title: c.title,
    status: c.status,
    expired: c.expiryDate !== null && c.expiryDate < new Date(),
    anchored: c.txHash !== null,
    chainId: c.chainId,
    contractAddress: c.contractAddress,
    txHash: c.txHash,
    blockNumber: c.blockNumber === null ? null : c.blockNumber.toString(),
    anchoredAt: c.anchoredAt?.toISOString() ?? null,
  };
}

function presentPublic(a: PublicRow): PublicBadge {
  const s = a.snapshot as Snapshot;
  const { state, reason } = awardState(a, a.certificate?.status ?? null);
  return {
    verifyId: a.verifyId,
    name: s.name,
    description: s.description,
    category: s.category,
    criteria: s.criteria,
    style: s.style as PublicBadge['style'],
    icon: s.icon as PublicBadge['icon'],
    color: s.color,
    imageUrl: s.imageAssetId ? `/api/public/badges/${a.verifyId}/image` : null,
    state,
    stateReason: reason,
    awardedAt: a.awardedAt.toISOString(),
    expiresAt: a.expiresAt?.toISOString() ?? null,
    recipientLabel: maskName(a.recipient.fullName),
    institution: {
      name: a.institution.name,
      slug: a.institution.publicProfileEnabled ? a.institution.slug : null,
      isDemo: a.institution.isDemo,
      verified: standingOf(a.institution) === 'VERIFIED',
    },
    demo: a.institution.isDemo,
    linkedCertificate: evidence(a.certificate),
    badgeEvidence: { anchored: false, note: BADGE_EVIDENCE_NOTE },
  };
}

export async function getPublicBadge(verifyId: string) {
  const row = await prisma.badgeAward.findUnique({
    where: { verifyId },
    include: publicInclude,
  });
  if (!row) throw notFound('No badge was found with this ID');
  return presentPublic(row);
}

export async function getPublicBadgeImage(verifyId: string) {
  const row = await prisma.badgeAward.findUnique({
    where: { verifyId },
    select: { snapshot: true, institutionId: true },
  });
  const assetId = (row?.snapshot as Snapshot | undefined)?.imageAssetId;
  if (!row || !assetId) throw notFound('Image not found');
  return getBadgeImage(row.institutionId, assetId);
}

const toStudent = (a: PublicRow): StudentBadge => {
  const p = presentPublic(a);
  const consent = a.shareConsentAt !== null;
  return {
    ...p,
    id: a.id,
    shareConsent: consent,
    canShare: consent && p.state === 'active' && !p.demo && p.institution.verified,
  };
};

/** Students only ever see awards of recipient records bound to their own account */
const mine = (userId: string): Prisma.BadgeAwardWhereInput => ({ recipient: { userId } });

export async function listStudentBadges(req: Request) {
  const rows = await prisma.badgeAward.findMany({
    where: mine(getAuth(req).user.id),
    orderBy: { awardedAt: 'desc' },
    take: 200,
    include: publicInclude,
  });
  return rows.map(toStudent);
}

export async function getStudentBadge(id: string, req: Request) {
  const row = await prisma.badgeAward.findFirst({
    where: { id, ...mine(getAuth(req).user.id) },
    include: publicInclude,
  });
  if (!row) throw notFound('Badge not found');
  return toStudent(row);
}

export async function setShareConsent(id: string, consent: boolean, req: Request) {
  const { user } = getAuth(req);
  const row = await prisma.badgeAward.findFirst({
    where: { id, ...mine(user.id) },
    include: publicInclude,
  });
  if (!row) throw notFound('Badge not found');
  const p = presentPublic(row);
  if (consent && (p.demo || p.state !== 'active' || !p.institution.verified)) {
    throw conflict(
      p.demo
        ? 'Demo badges are test records and cannot be promoted'
        : p.state !== 'active'
          ? 'Only an active badge can be promoted'
          : 'Badges can only be promoted while the institution is verified',
      'BADGE_NOT_SHAREABLE',
    );
  }
  await prisma.$transaction(async (tx) => {
    await tx.badgeAward.update({
      where: { id },
      data: { shareConsentAt: consent ? new Date() : null },
    });
    await recordAudit(tx, {
      action: 'BADGE_SHARE_CONSENT',
      actorUserId: user.id,
      institutionId: row.institutionId,
      entityType: 'badge_award',
      entityId: id,
      metadata: { consent },
      req,
    });
  });
  return getStudentBadge(id, req);
}
