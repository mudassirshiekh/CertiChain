import type { AuditAction } from '@certichain/shared';
import type { Request } from 'express';
import type { Db } from '../../db/prisma';
import type { Prisma } from '../../generated/prisma/client';
import { requestContext } from '../../lib/http';

export interface AuditEntry {
  action: AuditAction;
  actorUserId?: string | null;
  institutionId?: string | null;
  entityType?: string;
  entityId?: string;
  /** Never put passwords, tokens or other secrets here. */
  metadata?: Prisma.InputJsonObject;
  req?: Request;
}

/**
 * Append an audit record. Pass the transaction client when the audited change happens
 * inside a transaction, so the log entry commits (or rolls back) together with it.
 */
export async function recordAudit(db: Db, entry: AuditEntry): Promise<void> {
  const ctx = entry.req ? requestContext(entry.req) : { ipAddress: null, userAgent: null };
  await db.auditLog.create({
    data: {
      action: entry.action,
      actorUserId: entry.actorUserId ?? null,
      institutionId: entry.institutionId ?? null,
      entityType: entry.entityType ?? null,
      entityId: entry.entityId ?? null,
      metadata: entry.metadata,
      ipAddress: ctx.ipAddress,
      userAgent: ctx.userAgent,
    },
  });
}
