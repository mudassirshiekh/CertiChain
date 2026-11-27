import type { CreateRecipientInput, UpdateRecipientInput } from '@certichain/shared';
import type { Request } from 'express';
import { prisma, type Db } from '../../db/prisma';
import type { Prisma } from '../../generated/prisma/client';
import { conflict, notFound } from '../../lib/errors';
import { paginate } from '../../lib/http';
import { recordAudit } from '../audit/audit.service';

export const recipientSelect = {
  id: true,
  fullName: true,
  email: true,
  externalRef: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.RecipientSelect;

const emailTaken = () =>
  conflict('A recipient with this email already exists', 'RECIPIENT_EMAIL_IN_USE');

export async function listRecipients(
  institutionId: string,
  query: { page: number; pageSize: number; search?: string },
) {
  const where: Prisma.RecipientWhereInput = {
    institutionId,
    ...(query.search && {
      OR: [
        { fullName: { contains: query.search, mode: 'insensitive' } },
        { email: { contains: query.search, mode: 'insensitive' } },
        { externalRef: { contains: query.search, mode: 'insensitive' } },
      ],
    }),
  };
  const [data, total] = await Promise.all([
    prisma.recipient.findMany({
      where,
      select: { ...recipientSelect, _count: { select: { certificates: true } } },
      orderBy: [{ fullName: 'asc' }, { createdAt: 'asc' }],
      ...paginate(query.page, query.pageSize),
    }),
    prisma.recipient.count({ where }),
  ]);
  return { data, page: query.page, pageSize: query.pageSize, total };
}

export async function getRecipient(institutionId: string, id: string) {
  const recipient = await prisma.recipient.findFirst({
    where: { id, institutionId },
    select: { ...recipientSelect, _count: { select: { certificates: true } } },
  });
  if (!recipient) throw notFound('Recipient not found');
  return recipient;
}

export async function createRecipient(db: Db, input: CreateRecipientInput, req: Request) {
  const auth = req.auth!;
  const institutionId = auth.user.institutionId!;
  const existing = await db.recipient.findUnique({
    where: { institutionId_email: { institutionId, email: input.email } },
    select: { id: true },
  });
  if (existing) throw emailTaken();

  const recipient = await db.recipient.create({
    data: {
      institutionId,
      fullName: input.fullName,
      email: input.email,
      externalRef: input.externalRef ?? null,
    },
    select: recipientSelect,
  });
  await recordAudit(db, {
    action: 'RECIPIENT_CREATED',
    actorUserId: auth.user.id,
    institutionId,
    entityType: 'recipient',
    entityId: recipient.id,
    req,
  });
  return recipient;
}

export async function updateRecipient(id: string, input: UpdateRecipientInput, req: Request) {
  const auth = req.auth!;
  const institutionId = auth.user.institutionId!;
  const current = await getRecipient(institutionId, id);

  const data: Prisma.RecipientUpdateInput = {};
  if (input.fullName !== undefined && input.fullName !== current.fullName)
    data.fullName = input.fullName;
  if (input.email !== undefined && input.email !== current.email) {
    const taken = await prisma.recipient.findUnique({
      where: { institutionId_email: { institutionId, email: input.email } },
      select: { id: true },
    });
    if (taken) throw emailTaken();
    data.email = input.email;
  }
  if (input.externalRef !== undefined && (input.externalRef ?? null) !== current.externalRef) {
    data.externalRef = input.externalRef ?? null;
  }
  const changedFields = Object.keys(data);
  if (changedFields.length === 0) return current;

  return prisma.$transaction(async (tx) => {
    // Issued certificates keep their snapshot of the recipient name; only the record changes
    const updated = await tx.recipient.update({ where: { id }, data, select: recipientSelect });
    await recordAudit(tx, {
      action: 'RECIPIENT_UPDATED',
      actorUserId: auth.user.id,
      institutionId,
      entityType: 'recipient',
      entityId: id,
      metadata: { changedFields },
      req,
    });
    return updated;
  });
}

export async function deleteRecipient(id: string, req: Request) {
  const auth = req.auth!;
  const institutionId = auth.user.institutionId!;
  const recipient = await getRecipient(institutionId, id);
  if (recipient._count.certificates > 0) {
    throw conflict('Recipients with certificates cannot be deleted', 'RECIPIENT_HAS_CERTIFICATES');
  }
  await prisma.$transaction(async (tx) => {
    await tx.recipient.delete({ where: { id } });
    await recordAudit(tx, {
      action: 'RECIPIENT_DELETED',
      actorUserId: auth.user.id,
      institutionId,
      entityType: 'recipient',
      entityId: id,
      req,
    });
  });
}
