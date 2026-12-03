import {
  certificateDataHash,
  certIdHash,
  sha256Bytes,
  testNetworkName,
  type TemplateLayout,
} from '@certichain/shared';
import { chainIdForTarget } from '../../blockchain/registries';
import { env } from '../../config/env';
import type { Db } from '../../db/prisma';
import { Prisma } from '../../generated/prisma/client';
import type { RegistryTarget, BlockchainJobType } from '../../generated/prisma/enums';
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
  isDemo: boolean;
  registryTarget: RegistryTarget;
}

export const issuingInstitutionSelect = {
  id: true,
  name: true,
  logo: true,
  logoMimeType: true,
  isDemo: true,
  status: true,
  registryTarget: true,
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
  template: { layout: TemplateLayout; config: unknown; design?: unknown },
  f: CertificateFields,
) {
  const testNetwork = testNetworkName(chainIdForTarget(institution.registryTarget));
  const pdf = await renderCertificatePdf({ ...f, institution, template, testNetwork });
  return { pdf, fileHash: sha256Bytes(pdf) };
}

/**
 * Queues an anchoring job. Institutions in WALLET signing mode get an AWAITING_SIGNATURE job that
 * only one of their authorised wallets can complete; the server's relayer never touches it, and a
 * wallet job is never silently converted to server signing.
 */
export async function queueBlockchainJob(
  db: Db,
  type: BlockchainJobType,
  certificateIds: string[],
) {
  const owner = await db.certificate.findFirst({
    where: { id: { in: certificateIds } },
    select: { institutionId: true, institution: { select: { signingMode: true } } },
  });
  const wallet = owner?.institution.signingMode === 'WALLET';
  return db.blockchainJob.create({
    data: {
      type,
      certificateIds,
      maxAttempts: env.CHAIN_MAX_ATTEMPTS,
      ...(wallet && {
        status: 'AWAITING_SIGNATURE' as const,
        signingMode: 'WALLET' as const,
        institutionId: owner!.institutionId,
      }),
    },
  });
}

export function isUniqueViolation(err: unknown) {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}

export { certIdHash };
