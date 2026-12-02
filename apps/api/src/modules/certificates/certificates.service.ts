import {
  EXPIRING_SOON_DAYS,
  type CertificateListQuery,
  type CreateCertificateInput,
  type ReissueCertificateInput,
} from '@certichain/shared';
import type { Request } from 'express';
import { randomUUID } from 'node:crypto';
import { explorerTxUrl } from '../../blockchain/client';
import { chainIdForTarget, getRegistryContext } from '../../blockchain/registries';
import { prisma } from '../../db/prisma';
import type { Prisma } from '../../generated/prisma/client';
import { addDays, fromDateOnly, toDateOnly, todayDate } from '../../lib/dates';
import { conflict, gone, notFound } from '../../lib/errors';
import { paginate } from '../../lib/http';
import { generateCertificateCode, generateSalt } from '../../lib/ids';
import { verifyUrl } from '../../pdf/render';
import { recordAudit } from '../audit/audit.service';
import {
  getUsableTemplate,
  resolveDefaultTemplate,
  snapshotOf,
} from '../templates/templates.service';
import {
  certIdHash,
  computeDataHash,
  isUniqueViolation,
  issuingInstitutionSelect,
  queueBlockchainJob,
  renderDocument,
  type CertificateFields,
} from './issuance';

// ───────────────────────────── Serialization ─────────────────────────────

export const certificateSelect = {
  id: true,
  code: true,
  status: true,
  recipientName: true,
  title: true,
  description: true,
  grade: true,
  issueDate: true,
  expiryDate: true,
  batchId: true,
  dataHash: true,
  fileHash: true,
  chainId: true,
  contractAddress: true,
  txHash: true,
  blockNumber: true,
  anchoredAt: true,
  revokedAt: true,
  revocationReason: true,
  revokeTxHash: true,
  revokeConfirmedAt: true,
  revokeBlockNumber: true,
  createdAt: true,
  updatedAt: true,
  recipient: { select: { id: true, fullName: true, email: true, externalRef: true } },
  template: { select: { id: true, name: true, layout: true } },
  issuedBy: { select: { id: true, name: true } },
  revokedBy: { select: { id: true, name: true } },
  replaces: { select: { id: true, code: true } },
  replacedBy: { select: { id: true, code: true } },
} satisfies Prisma.CertificateSelect;

type CertificateRow = Prisma.CertificateGetPayload<{ select: typeof certificateSelect }>;

export function serializeCertificate(c: CertificateRow) {
  const today = todayDate();
  const expired = c.expiryDate !== null && c.expiryDate < today;
  const expiringSoon =
    c.expiryDate !== null && !expired && c.expiryDate <= addDays(today, EXPIRING_SOON_DAYS);
  return {
    id: c.id,
    code: c.code,
    status: c.status,
    expired,
    expiringSoon,
    recipientName: c.recipientName,
    title: c.title,
    description: c.description,
    grade: c.grade,
    issueDate: toDateOnly(c.issueDate),
    expiryDate: c.expiryDate ? toDateOnly(c.expiryDate) : null,
    recipient: c.recipient,
    template: c.template,
    batchId: c.batchId,
    issuedBy: c.issuedBy,
    verifyUrl: verifyUrl(c.code),
    pdfReady: c.fileHash !== null,
    blockchain: {
      certIdHash: certIdHash(c.code),
      dataHash: c.dataHash,
      fileHash: c.fileHash,
      chainId: c.chainId,
      contractAddress: c.contractAddress,
      txHash: c.txHash,
      blockNumber: c.blockNumber === null ? null : c.blockNumber.toString(),
      anchoredAt: c.anchoredAt,
      explorerUrl: explorerTxUrl(c.chainId, c.txHash),
    },
    revocation: c.revokedAt
      ? {
          revokedAt: c.revokedAt,
          reason: c.revocationReason,
          revokedBy: c.revokedBy,
          txHash: c.revokeTxHash,
          confirmedAt: c.revokeConfirmedAt,
          blockNumber: c.revokeBlockNumber === null ? null : c.revokeBlockNumber.toString(),
          explorerUrl: explorerTxUrl(c.chainId, c.revokeTxHash),
        }
      : null,
    replaces: c.replaces,
    replacedBy: c.replacedBy,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  };
}

// ─────────────────────────────── Queries ─────────────────────────────────

export async function listCertificates(institutionId: string, q: CertificateListQuery) {
  const today = todayDate();
  const and: Prisma.CertificateWhereInput[] = [{ institutionId }];

  if (q.status) and.push({ status: q.status });
  if (q.recipientId) and.push({ recipientId: q.recipientId });
  if (q.templateId) and.push({ templateId: q.templateId });
  if (q.batchId) and.push({ batchId: q.batchId });
  if (q.issuedFrom) and.push({ issueDate: { gte: fromDateOnly(q.issuedFrom) } });
  if (q.issuedTo) and.push({ issueDate: { lte: fromDateOnly(q.issuedTo) } });
  if (q.expiry === 'EXPIRED') and.push({ expiryDate: { lt: today } });
  if (q.expiry === 'EXPIRING_SOON') {
    and.push({ expiryDate: { gte: today, lte: addDays(today, EXPIRING_SOON_DAYS) } });
  }
  if (q.expiry === 'NOT_EXPIRED')
    and.push({ OR: [{ expiryDate: null }, { expiryDate: { gte: today } }] });
  if (q.expiry === 'NO_EXPIRY') and.push({ expiryDate: null });
  if (q.search) {
    and.push({
      OR: [
        { code: { contains: q.search.toUpperCase() } },
        { recipientName: { contains: q.search, mode: 'insensitive' } },
        { title: { contains: q.search, mode: 'insensitive' } },
        { recipient: { email: { contains: q.search, mode: 'insensitive' } } },
      ],
    });
  }

  const where: Prisma.CertificateWhereInput = { AND: and };
  const [rows, total] = await Promise.all([
    prisma.certificate.findMany({
      where,
      select: certificateSelect,
      orderBy: [{ [q.sort]: q.order }, { id: 'asc' }],
      ...paginate(q.page, q.pageSize),
    }),
    prisma.certificate.count({ where }),
  ]);
  return { data: rows.map(serializeCertificate), page: q.page, pageSize: q.pageSize, total };
}

async function findOwned(institutionId: string, id: string) {
  const c = await prisma.certificate.findFirst({
    where: { id, institutionId },
    select: certificateSelect,
  });
  if (!c) throw notFound('Certificate not found');
  return c;
}

/**
 * Revocations confirmed before the block number was stored: read it from the mined transaction on
 * the record's own registry (receipt must be successful and addressed to that registry), then keep it.
 */
async function fillRevokeBlock(
  c: Awaited<ReturnType<typeof findOwned>>,
  target: 'PRODUCTION' | 'SANDBOX',
) {
  if (!c.revokeTxHash || !c.revokeConfirmedAt || c.revokeBlockNumber !== null) return c;
  try {
    const ctx = await getRegistryContext(target);
    const receipt = await ctx.reader.provider.getTransactionReceipt(c.revokeTxHash);
    if (receipt?.status !== 1 || receipt.to?.toLowerCase() !== ctx.registryAddress) return c;
    return await prisma.certificate.update({
      where: { id: c.id },
      data: { revokeBlockNumber: BigInt(receipt.blockNumber) },
      select: certificateSelect,
    });
  } catch {
    return c; // shown without a block number until the chain can be read
  }
}

export async function getCertificate(institutionId: string, id: string) {
  const inst = await prisma.institution.findUniqueOrThrow({
    where: { id: institutionId },
    select: { registryTarget: true },
  });
  const c = await fillRevokeBlock(await findOwned(institutionId, id), inst.registryTarget);
  const job = await prisma.blockchainJob.findFirst({
    where: { certificateIds: { has: id } },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      signingMode: true,
      signerAddress: true,
      txHash: true,
      type: true,
      status: true,
      attempts: true,
      maxAttempts: true,
      lastError: true,
      runAfter: true,
      updatedAt: true,
    },
  });
  return {
    ...serializeCertificate(c),
    anchoring: job && {
      ...job,
      explorerUrl: explorerTxUrl(c.chainId ?? chainIdForTarget(inst.registryTarget), job.txHash),
    },
  };
}

export async function getCertificatePdf(institutionId: string, id: string) {
  const c = await prisma.certificate.findFirst({
    where: { id, institutionId },
    select: { code: true, status: true, file: { select: { content: true } } },
  });
  if (!c) throw notFound('Certificate not found');
  if (!c.file && c.status === 'REVOKED') {
    throw gone('This certificate was revoked before its PDF was generated', 'PDF_UNAVAILABLE');
  }
  if (!c.file)
    throw conflict('The PDF is still being generated. Try again shortly.', 'PDF_NOT_READY');
  return { code: c.code, content: Buffer.from(c.file.content) };
}

// ─────────────────────────────── Issuance ────────────────────────────────

const duplicateError = (code?: string) =>
  conflict(
    code
      ? `This recipient already has this certificate (${code}). Revoke it first or use reissue.`
      : 'This recipient already has a certificate with this title and issue date.',
    'DUPLICATE_CERTIFICATE',
  );

async function findLiveDuplicate(
  institutionId: string,
  recipientId: string,
  title: string,
  issueDate: Date,
) {
  return prisma.certificate.findFirst({
    where: {
      institutionId,
      recipientId,
      title: { equals: title, mode: 'insensitive' },
      issueDate,
      status: { not: 'REVOKED' },
    },
    select: { code: true },
  });
}

async function loadIssuingInstitution(institutionId: string) {
  return prisma.institution.findUniqueOrThrow({
    where: { id: institutionId },
    select: issuingInstitutionSelect,
  });
}

export async function createCertificate(input: CreateCertificateInput, req: Request) {
  const auth = req.auth!;
  const institutionId = auth.user.institutionId!;

  // Recipient: existing by id, or inline (reused when the email already exists with the same name)
  let recipientId: string | null = null;
  let recipientName: string;
  if (input.recipientId) {
    const r = await prisma.recipient.findFirst({
      where: { id: input.recipientId, institutionId },
      select: { id: true, fullName: true },
    });
    if (!r) throw notFound('Recipient not found');
    recipientId = r.id;
    recipientName = r.fullName;
  } else {
    const inline = input.recipient!;
    const existing = await prisma.recipient.findUnique({
      where: { institutionId_email: { institutionId, email: inline.email } },
      select: { id: true, fullName: true },
    });
    if (existing && existing.fullName.toLowerCase() !== inline.fullName.toLowerCase()) {
      throw conflict(
        `A recipient with this email already exists as "${existing.fullName}". Select them instead.`,
        'RECIPIENT_NAME_MISMATCH',
      );
    }
    recipientId = existing?.id ?? null;
    recipientName = existing?.fullName ?? inline.fullName;
  }

  const issueDate = fromDateOnly(input.issueDate);
  if (recipientId) {
    const dup = await findLiveDuplicate(institutionId, recipientId, input.title, issueDate);
    if (dup) throw duplicateError(dup.code);
  }

  const template = input.templateId
    ? await getUsableTemplate(prisma, institutionId, input.templateId)
    : await resolveDefaultTemplate(prisma, institutionId);
  const institution = await loadIssuingInstitution(institutionId);

  const fields: CertificateFields = {
    code: generateCertificateCode(),
    salt: generateSalt(),
    recipientName,
    title: input.title,
    description: input.description ?? null,
    grade: input.grade ?? null,
    issueDate,
    expiryDate: input.expiryDate ? fromDateOnly(input.expiryDate) : null,
  };
  const dataHash = computeDataHash(institutionId, fields);
  const { pdf, fileHash } = await renderDocument(institution, template, fields);
  const id = randomUUID();

  try {
    await prisma.$transaction(async (tx) => {
      if (!recipientId) {
        const r = await tx.recipient.create({
          data: {
            institutionId,
            fullName: input.recipient!.fullName,
            email: input.recipient!.email,
            externalRef: input.recipient!.externalRef ?? null,
          },
        });
        recipientId = r.id;
        await recordAudit(tx, {
          action: 'RECIPIENT_CREATED',
          actorUserId: auth.user.id,
          institutionId,
          entityType: 'recipient',
          entityId: r.id,
          req,
        });
      }
      await tx.certificate.create({
        data: {
          id,
          ...fields,
          institutionId,
          recipientId,
          templateId: template.id,
          templateSnapshot: snapshotOf(template),
          issuedById: auth.user.id,
          dataHash,
          fileHash,
          status: 'PENDING',
        },
      });
      await tx.certificateFile.create({
        data: { certificateId: id, content: new Uint8Array(pdf), sizeBytes: pdf.length },
      });
      await queueBlockchainJob(tx, 'ISSUE', [id]);
      await recordAudit(tx, {
        action: 'CERTIFICATE_ISSUED',
        actorUserId: auth.user.id,
        institutionId,
        entityType: 'certificate',
        entityId: id,
        metadata: { code: fields.code, templateId: template.id },
        req,
      });
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw duplicateError();
    throw err;
  }
  return getCertificate(institutionId, id);
}

// ─────────────────────────── Revocation & reissue ────────────────────────

export async function revokeCertificate(id: string, reason: string, req: Request) {
  const auth = req.auth!;
  const institutionId = auth.user.institutionId!;
  const c = await findOwned(institutionId, id);
  if (c.status === 'REVOKED')
    throw conflict('This certificate is already revoked', 'ALREADY_REVOKED');

  await prisma.$transaction(async (tx) => {
    // Conditional update: a concurrent revoke cannot succeed twice
    const { count } = await tx.certificate.updateMany({
      where: { id, institutionId, status: { not: 'REVOKED' } },
      data: {
        status: 'REVOKED',
        revokedAt: new Date(),
        revokedById: auth.user.id,
        revocationReason: reason,
      },
    });
    if (count !== 1) throw conflict('This certificate is already revoked', 'ALREADY_REVOKED');
    // Always queued: the worker checks the chain and only sends a transaction if the record exists
    await queueBlockchainJob(tx, 'REVOKE', [id]);
    await recordAudit(tx, {
      action: 'CERTIFICATE_REVOKED',
      actorUserId: auth.user.id,
      institutionId,
      entityType: 'certificate',
      entityId: id,
      metadata: { code: c.code, reason, previousStatus: c.status },
      req,
    });
  });
  return getCertificate(institutionId, id);
}

export async function reissueCertificate(id: string, input: ReissueCertificateInput, req: Request) {
  const auth = req.auth!;
  const institutionId = auth.user.institutionId!;
  const original = await prisma.certificate.findFirst({
    where: { id, institutionId },
    include: { replacedBy: { select: { code: true } } },
  });
  if (!original) throw notFound('Certificate not found');
  if (original.replacedBy) {
    throw conflict(
      `This certificate was already reissued as ${original.replacedBy.code}`,
      'ALREADY_REISSUED',
    );
  }

  const template = input.templateId
    ? await getUsableTemplate(prisma, institutionId, input.templateId)
    : await getUsableTemplate(prisma, institutionId, original.templateId);
  const institution = await loadIssuingInstitution(institutionId);

  const fields: CertificateFields = {
    code: generateCertificateCode(),
    salt: generateSalt(),
    recipientName: input.recipientName ?? original.recipientName,
    title: input.title ?? original.title,
    description: input.description !== undefined ? input.description : original.description,
    grade: input.grade !== undefined ? input.grade : original.grade,
    issueDate: input.issueDate ? fromDateOnly(input.issueDate) : original.issueDate,
    expiryDate:
      input.expiryDate !== undefined
        ? input.expiryDate
          ? fromDateOnly(input.expiryDate)
          : null
        : original.expiryDate,
  };
  if (fields.expiryDate && fields.expiryDate <= fields.issueDate) {
    throw conflict('Expiry date must be after the issue date', 'INVALID_DATES');
  }
  const dataHash = computeDataHash(institutionId, fields);
  const { pdf, fileHash } = await renderDocument(institution, template, fields);
  const newId = randomUUID();

  try {
    await prisma.$transaction(async (tx) => {
      if (original.status !== 'REVOKED') {
        const { count } = await tx.certificate.updateMany({
          where: { id, status: { not: 'REVOKED' } },
          data: {
            status: 'REVOKED',
            revokedAt: new Date(),
            revokedById: auth.user.id,
            revocationReason: `Reissued as ${fields.code}: ${input.reason}`,
          },
        });
        if (count !== 1)
          throw conflict('This certificate changed while reissuing; try again', 'CONFLICT');
        await queueBlockchainJob(tx, 'REVOKE', [id]);
        await recordAudit(tx, {
          action: 'CERTIFICATE_REVOKED',
          actorUserId: auth.user.id,
          institutionId,
          entityType: 'certificate',
          entityId: id,
          metadata: { code: original.code, reason: input.reason, reissuedAs: fields.code },
          req,
        });
      }
      await tx.certificate.create({
        data: {
          id: newId,
          ...fields,
          institutionId,
          recipientId: original.recipientId,
          templateId: template.id,
          templateSnapshot: snapshotOf(template),
          issuedById: auth.user.id,
          replacesCertificateId: id,
          dataHash,
          fileHash,
          status: 'PENDING',
        },
      });
      await tx.certificateFile.create({
        data: { certificateId: newId, content: new Uint8Array(pdf), sizeBytes: pdf.length },
      });
      await queueBlockchainJob(tx, 'ISSUE', [newId]);
      await recordAudit(tx, {
        action: 'CERTIFICATE_REISSUED',
        actorUserId: auth.user.id,
        institutionId,
        entityType: 'certificate',
        entityId: newId,
        metadata: { code: fields.code, replaces: original.code, reason: input.reason },
        req,
      });
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw conflict(
        'This certificate was already reissued or an identical certificate exists',
        'ALREADY_REISSUED',
      );
    }
    throw err;
  }
  return getCertificate(institutionId, newId);
}

/**
 * Re-queue blockchain work whose previous attempts all failed: issuance of a FAILED certificate,
 * or the on-chain revocation of a revoked certificate.
 */
export async function retryAnchoring(id: string, req: Request) {
  const auth = req.auth!;
  const institutionId = auth.user.institutionId!;
  const c = await findOwned(institutionId, id);

  if (c.status === 'REVOKED' && !c.revokeConfirmedAt) {
    const last = await prisma.blockchainJob.findFirst({
      where: { type: 'REVOKE', certificateIds: { has: id } },
      orderBy: { createdAt: 'desc' },
      select: { status: true },
    });
    if (last?.status !== 'FAILED') {
      throw conflict('The on-chain revocation has not failed; nothing to retry', 'NOT_FAILED');
    }
    await prisma.$transaction(async (tx) => {
      await queueBlockchainJob(tx, 'REVOKE', [id]);
      await recordAudit(tx, {
        action: 'CERTIFICATE_ANCHOR_RETRIED',
        actorUserId: auth.user.id,
        institutionId,
        entityType: 'certificate',
        entityId: id,
        metadata: { code: c.code, type: 'REVOKE' },
      });
    });
    return getCertificate(institutionId, id);
  }

  if (c.status !== 'FAILED') {
    throw conflict('Only certificates whose anchoring failed can be retried', 'NOT_FAILED');
  }
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.certificate.updateMany({
      where: { id, status: 'FAILED' },
      data: { status: 'PENDING' },
    });
    if (count !== 1)
      throw conflict('Only certificates whose anchoring failed can be retried', 'NOT_FAILED');
    await queueBlockchainJob(tx, 'ISSUE', [id]);
    await recordAudit(tx, {
      action: 'CERTIFICATE_ANCHOR_RETRIED',
      actorUserId: auth.user.id,
      institutionId,
      entityType: 'certificate',
      entityId: id,
      metadata: { code: c.code },
      req,
    });
  });
  return getCertificate(institutionId, id);
}
