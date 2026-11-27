import {
  certificateDataHash,
  certIdHash,
  sha256Bytes,
  type TemplateLayout,
} from '@certichain/shared';
import { env } from '../../config/env';
import type { Db } from '../../db/prisma';
import { Prisma } from '../../generated/prisma/client';
import type { BlockchainJobType } from '../../generated/prisma/enums';
import { toDateOnly } from '../../lib/dates';
import { renderCertificatePdf } from '../../pdf/render';

export interface CertificateFields {
  code: string;
  salt: string;
  recipientName: string;
  title: string;
  description: string | null;
  grade: string | null;
  issueDate: Date;
  expiryDate: Date | null;
}

export interface IssuingInstitution {
  id: string;
  name: string;
  logo: Uint8Array | null;
  logoMimeType: string | null;
}

export const issuingInstitutionSelect = {
  id: true,
  name: true,
  logo: true,
  logoMimeType: true,
  status: true,
} satisfies Prisma.InstitutionSelect;

/** Fingerprint of the certificate's data (see packages/shared/src/hashing.ts for the spec). */
export function computeDataHash(institutionId: string, f: CertificateFields) {
  return certificateDataHash({
    code: f.code,
    institutionId,
    recipientName: f.recipientName,
    title: f.title,
    description: f.description,
    grade: f.grade,
    issueDate: toDateOnly(f.issueDate),
    expiryDate: f.expiryDate ? toDateOnly(f.expiryDate) : null,
    salt: f.salt,
  });
}

/** Renders the PDF once; its SHA-256 becomes the permanent file fingerprint. */
export async function renderDocument(
  institution: IssuingInstitution,
  template: { layout: TemplateLayout; config: unknown },
  f: CertificateFields,
) {
  const pdf = await renderCertificatePdf({ ...f, institution, template });
  return { pdf, fileHash: sha256Bytes(pdf) };
}

export async function queueBlockchainJob(
  db: Db,
  type: BlockchainJobType,
  certificateIds: string[],
) {
  return db.blockchainJob.create({
    data: { type, certificateIds, maxAttempts: env.CHAIN_MAX_ATTEMPTS },
  });
}

export function isUniqueViolation(err: unknown) {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}

export { certIdHash };
