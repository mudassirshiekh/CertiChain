import {
  CSV_COLUMNS,
  CSV_MAX_ROWS,
  CSV_REQUIRED_COLUMNS,
  csvRowSchema,
  explorerTxUrl,
} from '@certichain/shared';
import { parse as parseCsv } from 'csv-parse/sync';
import type { Request } from 'express';
import { createHash, randomUUID } from 'node:crypto';
import { chainIdForTarget } from '../../blockchain/registries';
import { prisma, type Db } from '../../db/prisma';
import { Prisma } from '../../generated/prisma/client';
import { fromDateOnly } from '../../lib/dates';
import { badRequest, conflict, gone, notFound } from '../../lib/errors';
import { paginate } from '../../lib/http';
import { generateCertificateCode, generateSalt } from '../../lib/ids';
import { recordAudit } from '../audit/audit.service';
import { computeDataHash, isUniqueViolation } from '../certificates/issuance';
import {
  getUsableTemplate,
  resolveDefaultTemplate,
  snapshotOf,
  templateSelect,
} from '../templates/templates.service';

/** A validated batch must be confirmed within this window, or validated again. */
export const BATCH_CONFIRM_WINDOW_MS = 24 * 3_600_000;
const PREVIEW_ROWS = 10;

export interface RowError {
  row: number;
  field?: string;
  message: string;
}

export interface StagedRow {
  row: number;
  recipientName: string;
  email: string;
  title: string;
  description: string | null;
  grade: string | null;
  issueDate: string;
  expiryDate: string | null;
  externalRef: string | null;
}

export const CSV_TEMPLATE =
  `${CSV_COLUMNS.join(',')}\n` +
  'Jane Doe,jane.doe@example.com,Bachelor of Science in Computer Science,2026-06-30,Awarded with honours,First Class,,STU-1001\n';

const normalizeHeader = (h: string) =>
  h
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
const dupKey = (email: string, title: string, issueDate: string) =>
  `${email}|${title.toLowerCase()}|${issueDate}`;

const batchSelect = {
  id: true,
  fileName: true,
  status: true,
  totalRows: true,
  invalidCount: true,
  successCount: true,
  failedCount: true,
  createdAt: true,
  updatedAt: true,
  template: { select: { id: true, name: true, layout: true } },
  createdBy: { select: { id: true, name: true } },
} satisfies Prisma.IssuanceBatchSelect;

type BatchRow = Prisma.IssuanceBatchGetPayload<{ select: typeof batchSelect }>;

const serializeBatch = (b: BatchRow) => ({
  ...b,
  validRows: b.totalRows - b.invalidCount,
  confirmBy:
    b.status === 'VALIDATED' ? new Date(b.createdAt.getTime() + BATCH_CONFIRM_WINDOW_MS) : null,
});

// ─────────────────────────────── Validation ──────────────────────────────

function readCsv(buffer: Buffer): Record<string, string>[] {
  const text = buffer.toString('utf8');
  if (text.includes('�')) throw badRequest('The file must be UTF-8 encoded', 'INVALID_ENCODING');
  try {
    return parseCsv(text, {
      bom: true,
      trim: true,
      skip_empty_lines: true,
      max_record_size: 20_000,
      to_line: CSV_MAX_ROWS + 2, // header + max rows + 1 (to detect overflow)
      columns: (headers: string[]) => {
        const normalized = headers.map(normalizeHeader);
        const dup = normalized.find((h, i) => normalized.indexOf(h) !== i);
        if (dup) throw new Error(`Duplicate column "${dup}"`);
        return normalized;
      },
    }) as Record<string, string>[];
  } catch (err) {
    throw badRequest(
      `The CSV file could not be read: ${err instanceof Error ? err.message : String(err)}`,
      'INVALID_CSV',
    );
  }
}

export async function validateBatch(
  file: { buffer: Buffer; originalname: string; mimetype: string },
  templateId: string | undefined,
  req: Request,
) {
  const auth = req.auth!;
  const institutionId = auth.user.institutionId!;

  if (!/\.csv$/i.test(file.originalname))
    throw badRequest('Upload a .csv file', 'INVALID_FILE_TYPE');

  const template = templateId
    ? await getUsableTemplate(prisma, institutionId, templateId)
    : await resolveDefaultTemplate(prisma, institutionId);

  const records = readCsv(file.buffer);
  if (records.length === 0) throw badRequest('The CSV file has no data rows', 'EMPTY_FILE');
  if (records.length > CSV_MAX_ROWS) {
    throw badRequest(`A batch can contain at most ${CSV_MAX_ROWS} rows`, 'TOO_MANY_ROWS');
  }

  const headers = Object.keys(records[0]!);
  const missing = CSV_REQUIRED_COLUMNS.filter((c) => !headers.includes(c));
  if (missing.length) {
    throw badRequest(`Missing required column(s): ${missing.join(', ')}`, 'MISSING_COLUMNS', {
      missing,
      expected: CSV_COLUMNS,
    });
  }
  const warnings: string[] = [];
  const unknown = headers.filter((h) => !(CSV_COLUMNS as readonly string[]).includes(h));
  if (unknown.length) warnings.push(`Ignored unknown column(s): ${unknown.join(', ')}`);

  // 1. Row-level schema validation and in-file duplicate detection
  const errors: RowError[] = [];
  const candidates: StagedRow[] = [];
  const firstRowByKey = new Map<string, number>();
  const nameByEmail = new Map<string, { name: string; row: number }>();

  records.forEach((record, index) => {
    const row = index + 2; // spreadsheet line number (header is line 1)
    const input = Object.fromEntries(CSV_COLUMNS.map((c) => [c, record[c] ?? '']));
    const parsed = csvRowSchema.safeParse(input);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        errors.push({ row, field: String(issue.path[0] ?? ''), message: issue.message });
      }
      return;
    }
    const v = parsed.data;
    const key = dupKey(v.recipient_email, v.title, v.issue_date);
    const first = firstRowByKey.get(key);
    if (first) {
      errors.push({
        row,
        message: `Duplicate of row ${first} (same recipient, title and issue date)`,
      });
      return;
    }
    const known = nameByEmail.get(v.recipient_email);
    if (known && known.name.toLowerCase() !== v.recipient_name.toLowerCase()) {
      errors.push({
        row,
        field: 'recipient_email',
        message: `Email is used with a different name on row ${known.row} ("${known.name}")`,
      });
      return;
    }
    firstRowByKey.set(key, row);
    nameByEmail.set(v.recipient_email, { name: v.recipient_name, row });
    candidates.push({
      row,
      recipientName: v.recipient_name,
      email: v.recipient_email,
      title: v.title,
      description: v.description ?? null,
      grade: v.grade ?? null,
      issueDate: v.issue_date,
      expiryDate: v.expiry_date ?? null,
      externalRef: v.external_ref ?? null,
    });
  });

  // 2. Checks against existing records
  const emails = [...new Set(candidates.map((r) => r.email))];
  const [recipients, live] = emails.length
    ? await Promise.all([
        prisma.recipient.findMany({
          where: { institutionId, email: { in: emails } },
          select: { email: true, fullName: true },
        }),
        prisma.certificate.findMany({
          where: {
            institutionId,
            status: { not: 'REVOKED' },
            recipient: { email: { in: emails } },
          },
          select: {
            code: true,
            title: true,
            issueDate: true,
            recipient: { select: { email: true } },
          },
        }),
      ])
    : [[], []];
  const existingName = new Map(recipients.map((r) => [r.email, r.fullName]));
  const issued = new Map(
    live.map((c) => [
      dupKey(c.recipient.email, c.title, c.issueDate.toISOString().slice(0, 10)),
      c.code,
    ]),
  );

  const valid: StagedRow[] = [];
  for (const r of candidates) {
    const name = existingName.get(r.email);
    if (name && name.toLowerCase() !== r.recipientName.toLowerCase()) {
      errors.push({
        row: r.row,
        field: 'recipient_name',
        message: `This email belongs to existing recipient "${name}"`,
      });
      continue;
    }
    const code = issued.get(dupKey(r.email, r.title, r.issueDate));
    if (code) {
      errors.push({ row: r.row, message: `Already issued as ${code}` });
      continue;
    }
    valid.push(r);
  }
  errors.sort((a, b) => a.row - b.row);

  if (valid.length === 0) {
    throw badRequest('No rows in this file can be issued', 'NO_VALID_ROWS', { errors });
  }

  const fileSha256 = createHash('sha256').update(file.buffer).digest('hex');
  const previous = await prisma.issuanceBatch.findFirst({
    where: { institutionId, fileSha256, status: { not: 'VALIDATED' } },
    select: { id: true, createdAt: true },
    orderBy: { createdAt: 'desc' },
  });
  if (previous) {
    warnings.push('This exact file was already issued before. Duplicate rows have been excluded.');
  }

  const invalidRows = new Set(errors.map((e) => e.row)).size;
  const batch = await prisma.$transaction(async (tx) => {
    const created = await tx.issuanceBatch.create({
      data: {
        institutionId,
        createdById: auth.user.id,
        templateId: template.id,
        fileName: file.originalname.slice(0, 255),
        fileSha256,
        totalRows: records.length,
        invalidCount: invalidRows,
        rows: valid as unknown as Prisma.InputJsonArray,
        errors: errors as unknown as Prisma.InputJsonArray,
        status: 'VALIDATED',
      },
      select: batchSelect,
    });
    await recordAudit(tx, {
      action: 'BATCH_VALIDATED',
      actorUserId: auth.user.id,
      institutionId,
      entityType: 'batch',
      entityId: created.id,
      metadata: { totalRows: records.length, validRows: valid.length, invalidRows },
      req,
    });
    return created;
  });

  return {
    batch: serializeBatch(batch),
    errors,
    warnings,
    duplicateOfBatchId: previous?.id ?? null,
    preview: valid.slice(0, PREVIEW_ROWS),
  };
}

// ─────────────────────────────── Confirmation ────────────────────────────

export async function confirmBatch(id: string, skipInvalid: boolean, req: Request) {
  const auth = req.auth!;
  const institutionId = auth.user.institutionId!;
  const batch = await prisma.issuanceBatch.findFirst({ where: { id, institutionId } });
  if (!batch) throw notFound('Batch not found');
  if (batch.status !== 'VALIDATED') {
    throw conflict('This batch has already been confirmed', 'BATCH_ALREADY_CONFIRMED');
  }
  if (Date.now() - batch.createdAt.getTime() > BATCH_CONFIRM_WINDOW_MS) {
    throw gone('This validation has expired. Upload the file again.', 'BATCH_EXPIRED');
  }
  if (batch.invalidCount > 0 && !skipInvalid) {
    throw conflict(
      `${batch.invalidCount} row(s) have errors. Fix the file or confirm issuing only the valid rows.`,
      'BATCH_HAS_ERRORS',
    );
  }
  const rows = (batch.rows ?? []) as unknown as StagedRow[];
  if (rows.length === 0) throw conflict('This batch has no rows to issue', 'BATCH_EMPTY');

  try {
    // All-or-nothing: either every valid row becomes a certificate, or nothing changes
    await prisma.$transaction(
      async (tx) => {
        const claimed = await tx.issuanceBatch.updateMany({
          where: { id, status: 'VALIDATED' },
          data: { status: 'PROCESSING', rows: Prisma.DbNull },
        });
        if (claimed.count !== 1) {
          throw conflict('This batch has already been confirmed', 'BATCH_ALREADY_CONFIRMED');
        }

        const unique = new Map(rows.map((r) => [r.email, r]));
        await tx.recipient.createMany({
          data: [...unique.values()].map((r) => ({
            institutionId,
            fullName: r.recipientName,
            email: r.email,
            externalRef: r.externalRef,
          })),
          skipDuplicates: true,
        });
        const recipients = await tx.recipient.findMany({
          where: { institutionId, email: { in: [...unique.keys()] } },
          select: { id: true, email: true },
        });
        const recipientId = new Map(recipients.map((r) => [r.email, r.id]));

        // Pin the template as it is now: later edits never change these certificates
        const snapshot = snapshotOf(
          await tx.template.findUniqueOrThrow({
            where: { id: batch.templateId },
            select: templateSelect,
          }),
        );
        await tx.certificate.createMany({
          data: rows.map((r) => {
            const fields = {
              code: generateCertificateCode(),
              salt: generateSalt(),
              recipientName: r.recipientName,
              title: r.title,
              description: r.description,
              grade: r.grade,
              issueDate: fromDateOnly(r.issueDate),
              expiryDate: r.expiryDate ? fromDateOnly(r.expiryDate) : null,
            };
            return {
              id: randomUUID(),
              ...fields,
              dataHash: computeDataHash(institutionId, fields),
              institutionId,
              recipientId: recipientId.get(r.email)!,
              templateId: batch.templateId,
              templateSnapshot: snapshot,
              issuedById: auth.user.id,
              batchId: id,
              batchRowNumber: r.row,
              status: 'PENDING' as const,
            };
          }),
        });
        await recordAudit(tx, {
          action: 'BATCH_CONFIRMED',
          actorUserId: auth.user.id,
          institutionId,
          entityType: 'batch',
          entityId: id,
          metadata: { certificates: rows.length, skippedInvalidRows: batch.invalidCount },
          req,
        });
      },
      { timeout: 60_000 },
    );
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw conflict(
        'Some of these certificates were issued after the file was validated. Validate the file again.',
        'DUPLICATE_CERTIFICATE',
      );
    }
    throw err;
  }
  return getBatch(institutionId, id);
}

// ──────────────────────────────── Queries ────────────────────────────────

export async function listBatches(institutionId: string, q: { page: number; pageSize: number }) {
  const where = { institutionId };
  const [rows, total] = await Promise.all([
    prisma.issuanceBatch.findMany({
      where,
      select: batchSelect,
      orderBy: { createdAt: 'desc' },
      ...paginate(q.page, q.pageSize),
    }),
    prisma.issuanceBatch.count({ where }),
  ]);
  return { data: rows.map(serializeBatch), page: q.page, pageSize: q.pageSize, total };
}

export async function getBatch(institutionId: string, id: string) {
  const batch = await prisma.issuanceBatch.findFirst({
    where: { id, institutionId },
    select: { ...batchSelect, errors: true },
  });
  if (!batch) throw notFound('Batch not found');
  const groups = await prisma.certificate.groupBy({
    by: ['status'],
    where: { batchId: id },
    _count: { _all: true },
  });
  const certificates = { PENDING: 0, ISSUED: 0, FAILED: 0, REVOKED: 0 };
  for (const g of groups) certificates[g.status] = g._count._all;
  const { errors, ...rest } = batch;
  return {
    ...serializeBatch(rest),
    errors: (errors ?? []) as unknown as RowError[],
    certificates,
    signing: await walletSigningProgress(institutionId, id),
  };
}

/**
 * Wallet-signed batches: one signature per chunk. Progress is derived from the chunks' own records
 * (never from the browser), so a closed tab or another wallet of the institution can resume.
 */
async function walletSigningProgress(institutionId: string, batchId: string) {
  const certs = await prisma.certificate.findMany({
    where: { batchId, institutionId },
    select: { id: true, status: true, fileHash: true },
  });
  const jobs = await prisma.blockchainJob.findMany({
    where: {
      institutionId,
      signingMode: 'WALLET',
      type: 'ISSUE_BATCH',
      certificateIds: { hasSome: certs.map((c) => c.id) },
    },
    orderBy: { createdAt: 'asc' },
  });
  if (jobs.length === 0) return null;
  const inst = await prisma.institution.findUniqueOrThrow({
    where: { id: institutionId },
    select: { registryTarget: true },
  });
  const chainId = chainIdForTarget(inst.registryTarget);
  const chunks = jobs.map((j) => ({
    id: j.id,
    status: j.status,
    certificates: j.certificateIds.length,
    txHash: j.txHash,
    signerAddress: j.signerAddress,
    explorerUrl: explorerTxUrl(chainId, j.txHash),
    lastError: j.lastError,
  }));
  const count = (s: string) => chunks.filter((c) => c.status === s).length;
  return {
    chunks,
    total: chunks.length,
    awaiting: count('AWAITING_SIGNATURE'),
    submitted: count('SUBMITTED'),
    confirmed: count('CONFIRMED'),
    /** Certificates whose documents are still being generated, so their chunk does not exist yet */
    preparing: certs.filter((c) => c.status === 'PENDING' && !c.fileHash).length,
  };
}

/** Recomputes a batch's progress from its certificates (called by the worker). */
export async function refreshBatchStatus(db: Db, batchId: string) {
  const groups = await db.certificate.groupBy({
    by: ['status'],
    where: { batchId },
    _count: { _all: true },
  });
  const count = (s: string) => groups.find((g) => g.status === s)?._count._all ?? 0;
  const pending = count('PENDING');
  const failed = count('FAILED');
  await db.issuanceBatch.updateMany({
    where: { id: batchId, status: { not: 'VALIDATED' } },
    data: {
      successCount: count('ISSUED'),
      failedCount: failed,
      status: pending > 0 ? 'PROCESSING' : failed > 0 ? 'PARTIAL' : 'COMPLETED',
    },
  });
}
