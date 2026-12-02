import type { UpdateInstitutionInput, UpdateInstitutionStatusInput } from '@certichain/shared';
import type { Request } from 'express';
import { prisma } from '../../db/prisma';
import type { Prisma } from '../../generated/prisma/client';
import type { InstitutionStatus } from '../../generated/prisma/enums';
import { badRequest, conflict, notFound } from '../../lib/errors';
import { paginate } from '../../lib/http';
import { cancelPendingGrants } from '../wallet/permissions.service';
import { recordAudit } from '../audit/audit.service';
import { institutionSelect } from '../selects';

export async function getInstitution(id: string) {
  const institution = await prisma.institution.findUnique({
    where: { id },
    select: institutionSelect,
  });
  if (!institution) throw notFound('Institution not found');
  return institution;
}

export async function updateOwnInstitution(input: UpdateInstitutionInput, req: Request) {
  const auth = req.auth!;
  const id = auth.user.institutionId!;
  const current = await getInstitution(id);

  const data: Prisma.InstitutionUpdateInput = {};
  if (input.name !== undefined && input.name !== current.name) data.name = input.name;
  if (input.contactEmail !== undefined && input.contactEmail !== current.contactEmail) {
    data.contactEmail = input.contactEmail;
  }
  if (input.website !== undefined && (input.website ?? null) !== current.website) {
    data.website = input.website ?? null;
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

  return prisma.$transaction(async (tx) => {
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
  const [data, total] = await Promise.all([
    prisma.institution.findMany({
      where,
      select: { ...institutionSelect, _count: { select: { users: true, certificates: true } } },
      orderBy: { createdAt: 'desc' },
      ...paginate(query.page, query.pageSize),
    }),
    prisma.institution.count({ where }),
  ]);
  return { data, page: query.page, pageSize: query.pageSize, total };
}

export async function getInstitutionForAdmin(id: string) {
  const institution = await prisma.institution.findUnique({
    where: { id },
    select: { ...institutionSelect, _count: { select: { users: true, certificates: true } } },
  });
  if (!institution) throw notFound('Institution not found');
  return institution;
}

/** Allowed status transitions (target → permitted current states). */
const TRANSITIONS: Record<UpdateInstitutionStatusInput['status'], InstitutionStatus[]> = {
  APPROVED: ['PENDING', 'SUSPENDED'],
  SUSPENDED: ['APPROVED'],
  REJECTED: ['PENDING'],
};

export async function changeInstitutionStatus(
  id: string,
  input: UpdateInstitutionStatusInput,
  req: Request,
) {
  const auth = req.auth!;
  const current = await getInstitution(id);

  if (!TRANSITIONS[input.status].includes(current.status)) {
    throw conflict(
      `Cannot change status from ${current.status} to ${input.status}`,
      'INVALID_STATUS_TRANSITION',
    );
  }

  return prisma.$transaction(async (tx) => {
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
    return updated;
  });
}
