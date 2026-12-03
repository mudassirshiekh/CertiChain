import type {
  UpdateInstitutionInput,
  UpdateInstitutionStatusInput,
  VerificationEvidence,
  VerifiedIdentityChangeInput,
} from '@certichain/shared';
import type { Request } from 'express';
import { prisma, type Db } from '../../db/prisma';
import type { Prisma } from '../../generated/prisma/client';
import type { InstitutionStatus } from '../../generated/prisma/enums';
import { badRequest, conflict, notFound } from '../../lib/errors';
import { paginate } from '../../lib/http';
import { assertRecentAuthentication } from '../auth/auth.service';
import { cancelPendingGrants } from '../wallet/permissions.service';
import { recordAudit } from '../audit/audit.service';
import { institutionSelect } from '../selects';
import {
  assertNameNotReserved,
  assertNoVerifiedNamesake,
  institutionNameKey,
  lockInstitutionName,
  lockInstitutionRow,
} from './names';

export async function getInstitution(id: string, db: Db = prisma) {
  const institution = await db.institution.findUnique({
    where: { id },
    select: institutionSelect,
  });
  if (!institution) throw notFound('Institution not found');
  return institution;
}

/**
 * Name, website and contact address are what an approval verified. Once a non-demo institution has
 * been reviewed they change only through the platform admin (`changeVerifiedIdentity`).
 */
const IDENTITY_FIELDS = ['name', 'contactEmail', 'website'] as const;

export async function updateOwnInstitution(input: UpdateInstitutionInput, req: Request) {
  const auth = req.auth!;
  const id = auth.user.institutionId!;

  return prisma.$transaction(async (tx) => {
    await lockInstitutionRow(tx, id);
    const current = await getInstitution(id, tx);

    const data: Prisma.InstitutionUpdateInput = {};
    if (input.name !== undefined && input.name !== current.name) data.name = input.name;
    if (input.contactEmail !== undefined && input.contactEmail !== current.contactEmail) {
      data.contactEmail = input.contactEmail;
    }
    if (input.website !== undefined && (input.website ?? null) !== current.website) {
      data.website = input.website ?? null;
    }
    if (!current.isDemo && current.status !== 'PENDING') {
      const locked = IDENTITY_FIELDS.filter((f) => data[f] !== undefined);
      if (locked.length > 0) {
        throw conflict(
          'Your verified name, website and contact email are locked. Ask CertiChain to review the change.',
          'IDENTITY_LOCKED',
        );
      }
    }
    if (typeof data.name === 'string') {
      if (current.isDemo) await assertNameNotReserved(tx, data.name, id);
      else await assertNoVerifiedNamesake(tx, data.name, id);
    }
    if (input.description !== undefined) {
      const description = input.description?.trim() || null;
      if (description !== current.description) data.description = description;
    }
    if (
      input.publicProfileEnabled !== undefined &&
      input.publicProfileEnabled !== current.publicProfileEnabled
    ) {
      if (input.publicProfileEnabled) {
        // Publishing is an explicit, informed opt-in, and never bypasses production approval
        if (input.acknowledgePublic !== true) {
          throw badRequest('Confirm what becomes public before publishing', 'ACK_REQUIRED');
        }
        if (current.status !== 'APPROVED') {
          throw conflict(
            'Only an approved institution can publish a public profile',
            'PROFILE_NOT_APPROVED',
          );
        }
        data.publicProfileEnabledAt = new Date();
      }
      data.publicProfileEnabled = input.publicProfileEnabled;
    }
    const changedFields = Object.keys(data);
    if (changedFields.length === 0) return current;

    const updated = await tx.institution.update({ where: { id }, data, select: institutionSelect });
    await recordAudit(tx, {
      action: 'INSTITUTION_UPDATED',
      actorUserId: auth.user.id,
      institutionId: id,
      entityType: 'institution',
      entityId: id,
      metadata: { changedFields },
      req,
    });
    return updated;
  });
}

// ─────────────────────────── Platform admin ───────────────────────────

/** Platform-admin view only: also who administers the institution and whether they proved an email. */
const adminSelect = {
  ...institutionSelect,
  _count: { select: { users: true, certificates: true } },
  users: {
    where: { role: 'INSTITUTION_ADMIN', status: 'ACTIVE' },
    orderBy: { createdAt: 'asc' },
    select: { name: true, email: true, emailVerifiedAt: true },
  },
} satisfies Prisma.InstitutionSelect;

function toAdminView({
  users,
  ...institution
}: Prisma.InstitutionGetPayload<{ select: typeof adminSelect }>) {
  const admin = users.find((u) => u.emailVerifiedAt) ?? users[0];
  return {
    ...institution,
    administrator: admin
      ? { name: admin.name, email: admin.email, emailVerified: !!admin.emailVerifiedAt }
      : null,
  };
}

export async function listInstitutions(query: {
  page: number;
  pageSize: number;
  status?: InstitutionStatus;
  search?: string;
}) {
  const where: Prisma.InstitutionWhereInput = {
    ...(query.status && { status: query.status }),
    ...(query.search && {
      OR: [
        { name: { contains: query.search, mode: 'insensitive' } },
        { slug: { contains: query.search, mode: 'insensitive' } },
        { contactEmail: { contains: query.search, mode: 'insensitive' } },
      ],
    }),
  };
  const [rows, total] = await Promise.all([
    prisma.institution.findMany({
      where,
      select: adminSelect,
      orderBy: { createdAt: 'desc' },
      ...paginate(query.page, query.pageSize),
    }),
    prisma.institution.count({ where }),
  ]);
  return { data: rows.map(toAdminView), page: query.page, pageSize: query.pageSize, total };
}

export async function getInstitutionForAdmin(id: string) {
  const institution = await prisma.institution.findUnique({ where: { id }, select: adminSelect });
  if (!institution) throw notFound('Institution not found');
  return toAdminView(institution);
}

/** Allowed status transitions (target → permitted current states). */
const TRANSITIONS: Record<UpdateInstitutionStatusInput['status'], InstitutionStatus[]> = {
  APPROVED: ['PENDING', 'SUSPENDED'],
  SUSPENDED: ['APPROVED'],
  REJECTED: ['PENDING'],
};

/** The evidence goes to the platform's audit trail only (no institution id, so tenants never see it). */
async function recordVerification(
  db: Db,
  req: Request,
  institutionId: string,
  evidence: VerificationEvidence,
  details: Prisma.InputJsonObject,
) {
  await recordAudit(db, {
    action: 'INSTITUTION_VERIFICATION_RECORDED',
    actorUserId: req.auth!.user.id,
    entityType: 'institution',
    entityId: institutionId,
    metadata: {
      method: evidence.method,
      note: evidence.note,
      reference: evidence.reference ?? null,
      ...details,
    },
    req,
  });
}

/** Everything that must hold before a non-demo institution may be presented as verified. */
async function assertApprovable(
  tx: Db,
  current: Awaited<ReturnType<typeof getInstitution>>,
  input: UpdateInstitutionStatusInput,
) {
  const { evidence, reviewed } = input;
  if (!evidence || !reviewed) {
    throw badRequest(
      'Record how you verified this institution before approving it',
      'VERIFICATION_EVIDENCE_REQUIRED',
    );
  }
  if (
    reviewed.name !== current.name ||
    reviewed.contactEmail !== current.contactEmail ||
    (reviewed.website ?? null) !== current.website
  ) {
    throw conflict(
      'The institution changed its details after you opened them. Review them again.',
      'DETAILS_CHANGED',
    );
  }
  const verifiedAdmins = await tx.user.count({
    where: {
      institutionId: current.id,
      role: 'INSTITUTION_ADMIN',
      status: 'ACTIVE',
      emailVerifiedAt: { not: null },
    },
  });
  if (verifiedAdmins === 0) {
    throw conflict(
      'The institution administrator has not verified their email address yet',
      'ADMIN_EMAIL_UNVERIFIED',
    );
  }
  await lockInstitutionName(tx, current.name);
  await assertNoVerifiedNamesake(tx, current.name, current.id);
  return evidence;
}

export async function changeInstitutionStatus(
  id: string,
  input: UpdateInstitutionStatusInput,
  req: Request,
) {
  const auth = req.auth!;
  // Suspension stays one step: it only ever removes trust, and may be urgent
  if (input.status !== 'SUSPENDED') {
    assertRecentAuthentication(req, 'to decide on an institution');
  }

  return prisma.$transaction(async (tx) => {
    await lockInstitutionRow(tx, id);
    const current = await getInstitution(id, tx);
    if (!TRANSITIONS[input.status].includes(current.status)) {
      throw conflict(
        `Cannot change status from ${current.status} to ${input.status}`,
        'INVALID_STATUS_TRANSITION',
      );
    }
    // Demo institutions are never presented as verified, so there is nothing to verify
    const evidence =
      input.status === 'APPROVED' && !current.isDemo
        ? await assertApprovable(tx, current, input)
        : null;

    const updated = await tx.institution.update({
      where: { id },
      data: {
        status: input.status,
        statusReason: input.status === 'APPROVED' ? null : (input.reason ?? null),
        ...(input.status === 'APPROVED' && !current.approvedAt && { approvedAt: new Date() }),
      },
      select: institutionSelect,
    });
    if (input.status !== 'APPROVED') {
      // Immediately sign out everyone at a suspended/rejected institution
      await tx.session.deleteMany({ where: { user: { institutionId: id } } });
      // Pending wallet requests can never be granted; active wallets show up as a suspension task
      await cancelPendingGrants(tx, id, 'INSTITUTION_' + input.status, req);
    }
    await recordAudit(tx, {
      action: 'INSTITUTION_STATUS_CHANGED',
      actorUserId: auth.user.id,
      institutionId: id,
      entityType: 'institution',
      entityId: id,
      metadata: { from: current.status, to: input.status, reason: input.reason ?? null },
      req,
    });
    if (evidence) {
      await recordVerification(tx, req, id, evidence, {
        decision: 'APPROVED',
        name: current.name,
        contactEmail: current.contactEmail,
        website: current.website,
      });
    }
    return updated;
  });
}

/**
 * The controlled way to change a verified identity: a platform admin, recently signed in, with fresh
 * evidence. The institution id, public address, certificates and their proofs do not change.
 */
export async function changeVerifiedIdentity(
  id: string,
  input: VerifiedIdentityChangeInput,
  req: Request,
) {
  const auth = req.auth!;
  assertRecentAuthentication(req, 'to change a verified identity');

  return prisma.$transaction(async (tx) => {
    await lockInstitutionRow(tx, id);
    const current = await getInstitution(id, tx);
    if (current.isDemo) {
      throw conflict('Demo institutions are not verified', 'DEMO_NOT_VERIFIABLE');
    }
    if (current.status !== 'APPROVED' && current.status !== 'SUSPENDED') {
      throw conflict('Only a verified institution has a locked identity', 'IDENTITY_NOT_LOCKED');
    }
    const next = {
      name: input.name ?? current.name,
      contactEmail: input.contactEmail ?? current.contactEmail,
      website: input.website === undefined ? current.website : input.website,
    };
    const changes = IDENTITY_FIELDS.filter((f) => next[f] !== current[f]).map((field) => ({
      field,
      from: current[field],
      to: next[field],
    }));
    if (changes.length === 0) throw badRequest('Nothing would change', 'NO_CHANGE');
    if (institutionNameKey(next.name) !== institutionNameKey(current.name)) {
      await lockInstitutionName(tx, next.name);
      await assertNoVerifiedNamesake(tx, next.name, id);
    }
    const updated = await tx.institution.update({
      where: { id },
      data: next,
      select: institutionSelect,
    });
    await recordAudit(tx, {
      action: 'INSTITUTION_IDENTITY_CHANGED',
      actorUserId: auth.user.id,
      institutionId: id,
      entityType: 'institution',
      entityId: id,
      metadata: { changes },
      req,
    });
    await recordVerification(tx, req, id, input.evidence, { decision: 'IDENTITY_CHANGE', changes });
    return updated;
  });
}
