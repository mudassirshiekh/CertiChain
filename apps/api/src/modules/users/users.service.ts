import type { UpdateUserInput } from '@certichain/shared';
import type { Request } from 'express';
import { prisma } from '../../db/prisma';
import type { Prisma } from '../../generated/prisma/client';
import type { Role, UserStatus } from '../../generated/prisma/enums';
import { badRequest, conflict, notFound } from '../../lib/errors';
import { paginate } from '../../lib/http';
import { reconcileUserPermissions } from '../wallet/permissions.service';
import { recordAudit } from '../audit/audit.service';
import { revokeUserSessions } from '../auth/session';
import { userSelect } from '../selects';

export async function listUsers(
  institutionId: string,
  query: { page: number; pageSize: number; role?: Role; status?: UserStatus; search?: string },
) {
  const where: Prisma.UserWhereInput = {
    institutionId,
    ...(query.role && { role: query.role }),
    ...(query.status && { status: query.status }),
    ...(query.search && {
      OR: [
        { name: { contains: query.search, mode: 'insensitive' } },
        { email: { contains: query.search, mode: 'insensitive' } },
      ],
    }),
  };
  const [data, total] = await Promise.all([
    prisma.user.findMany({
      where,
      select: userSelect,
      orderBy: [{ name: 'asc' }, { createdAt: 'asc' }],
      ...paginate(query.page, query.pageSize),
    }),
    prisma.user.count({ where }),
  ]);
  return { data, page: query.page, pageSize: query.pageSize, total };
}

/** Change an institution user's role or status. Admin-only; never across institutions. */
export async function updateUser(id: string, input: UpdateUserInput, req: Request) {
  const auth = req.auth!;
  const institutionId = auth.user.institutionId!;
  if (id === auth.user.id) {
    throw badRequest('You cannot change your own role or status', 'CANNOT_MODIFY_SELF');
  }

  return prisma.$transaction(async (tx) => {
    // Lock the institution's admin rows so two concurrent demotions cannot remove the last admin
    await tx.$queryRaw`SELECT id FROM users WHERE institution_id = ${institutionId}::uuid AND role = 'INSTITUTION_ADMIN' FOR UPDATE`;

    const target = await tx.user.findFirst({ where: { id, institutionId }, select: userSelect });
    if (!target) throw notFound('User not found');

    const nextRole = input.role ?? target.role;
    const nextStatus = input.status ?? target.status;
    const losesAdmin =
      target.role === 'INSTITUTION_ADMIN' &&
      target.status === 'ACTIVE' &&
      (nextRole !== 'INSTITUTION_ADMIN' || nextStatus !== 'ACTIVE');

    if (losesAdmin) {
      const otherAdmins = await tx.user.count({
        where: { institutionId, role: 'INSTITUTION_ADMIN', status: 'ACTIVE', id: { not: id } },
      });
      if (otherAdmins === 0) {
        throw conflict('An institution must keep at least one active admin', 'LAST_ADMIN');
      }
    }

    const changes: Prisma.InputJsonObject = {
      ...(nextRole !== target.role && { role: { from: target.role, to: nextRole } }),
      ...(nextStatus !== target.status && { status: { from: target.status, to: nextStatus } }),
    };
    if (Object.keys(changes).length === 0) return target;

    const updated = await tx.user.update({
      where: { id },
      data: { role: nextRole, status: nextStatus },
      select: userSelect,
    });
    if (nextStatus === 'DISABLED') await revokeUserSessions(tx, id);
    // Wallet permissions follow the user's role and status: queue on-chain removal when they lose them
    await reconcileUserPermissions(
      tx,
      { id, role: nextRole, status: nextStatus },
      nextStatus !== 'ACTIVE' ? 'USER_DEACTIVATED' : 'ROLE_CHANGED',
      req,
    );

    await recordAudit(tx, {
      action: 'USER_UPDATED',
      actorUserId: auth.user.id,
      institutionId,
      entityType: 'user',
      entityId: id,
      metadata: { changes },
      req,
    });
    return updated;
  });
}
