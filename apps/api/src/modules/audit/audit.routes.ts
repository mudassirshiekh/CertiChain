import { auditLogQuerySchema } from '@certichain/shared';
import { Router } from 'express';
import { prisma } from '../../db/prisma';
import type { Prisma } from '../../generated/prisma/client';
import { getAuth, requireRole } from '../../middleware/auth';
import { paginate, parse } from '../../lib/http';

export function createAuditRouter() {
  const router = Router();

  router.get('/', requireRole('INSTITUTION_ADMIN', 'PLATFORM_ADMIN'), async (req, res) => {
    const auth = getAuth(req);
    const query = parse(auditLogQuerySchema, req.query);

    // Institution admins are always pinned to their own institution, whatever they ask for
    const institutionId =
      auth.user.role === 'PLATFORM_ADMIN' ? query.institutionId : auth.user.institutionId!;

    const where: Prisma.AuditLogWhereInput = {
      ...(institutionId && { institutionId }),
      ...(query.action && { action: query.action }),
      ...(query.actorUserId && { actorUserId: query.actorUserId }),
      ...((query.from || query.to) && {
        createdAt: { ...(query.from && { gte: query.from }), ...(query.to && { lte: query.to }) },
      }),
    };

    const [data, total] = await Promise.all([
      prisma.auditLog.findMany({
        where,
        select: {
          id: true,
          action: true,
          entityType: true,
          entityId: true,
          metadata: true,
          ipAddress: true,
          createdAt: true,
          institutionId: true,
          actor: { select: { id: true, name: true, email: true } },
        },
        orderBy: { createdAt: 'desc' },
        ...paginate(query.page, query.pageSize),
      }),
      prisma.auditLog.count({ where }),
    ]);
    res.json({ data, page: query.page, pageSize: query.pageSize, total });
  });

  return router;
}
