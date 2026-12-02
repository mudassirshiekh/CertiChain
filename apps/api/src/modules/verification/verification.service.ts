import type {
  PublicCertificate,
  PublicCertificateStatus,
  PublicVerificationResponse,
} from '@certichain/shared';
import { prisma } from '../../db/prisma';
import type { Prisma } from '../../generated/prisma/client';
import type { VerificationMethod, VerificationResult } from '../../generated/prisma/enums';
import { addDays, todayDate, toDateOnly } from '../../lib/dates';
import { notFound } from '../../lib/errors';
import { logger } from '../../lib/logger';
import { standingOf } from '../institutions/profile.service';

/** Verifier IP hashes are kept for 90 days, then erased; the anonymous event remains. */
export const VERIFICATION_IP_RETENTION_DAYS = 90;

/** Same message for unknown, not-yet-anchored and non-matching lookups: they are indistinguishable. */
export const NO_MATCH_MESSAGE = 'No issued certificate matches this ID or file.';

/** Only the columns the public view needs are ever read. */
const publicSelect = {
  id: true,
  code: true,
  status: true,
  recipientName: true,
  title: true,
  issueDate: true,
  expiryDate: true,
  anchoredAt: true,
  chainId: true,
  contractAddress: true,
  institution: {
    select: {
      name: true,
      isDemo: true,
      status: true,
      onchainSuspended: true,
      slug: true,
      publicProfileEnabled: true,
    },
  },
} satisfies Prisma.CertificateSelect;

type PublicRow = Prisma.CertificateGetPayload<{ select: typeof publicSelect }>;

/**
 * Outcomes the server can decide from its own records. Results are never accepted from clients,
 * and TAMPERED is not used: a non-matching file is indistinguishable from an unknown one here.
 */
type Decision = Extract<
  VerificationResult,
  'VALID' | 'EXPIRED' | 'REVOKED' | 'PENDING' | 'NOT_FOUND'
>;

function decide(row: PublicRow | null): Decision {
  if (!row) return 'NOT_FOUND';
  if (row.status === 'REVOKED') return 'REVOKED';
  if (row.status !== 'ISSUED') return 'PENDING';
  return row.expiryDate !== null && row.expiryDate < todayDate() ? 'EXPIRED' : 'VALID';
}

/** Explicit allowlist mapping: adding a column to the query can never leak it. */
function toPublicCertificate(row: PublicRow, status: PublicCertificateStatus): PublicCertificate {
  return {
    code: row.code,
    status,
    recipientName: row.recipientName,
    title: row.title,
    institutionName: row.institution.name,
    institutionSlug: row.institution.publicProfileEnabled ? row.institution.slug : null,
    demo: row.institution.isDemo,
    institutionStanding: standingOf(row.institution),
    // Where the record lives, so a verifier reads the right registry (also for historical records)
    registry:
      row.chainId !== null && row.contractAddress
        ? { chainId: row.chainId, address: row.contractAddress.toLowerCase() }
        : null,
    issueDate: toDateOnly(row.issueDate),
    expiryDate: row.expiryDate ? toDateOnly(row.expiryDate) : null,
  };
}

async function recordEvent(
  certificateId: string | null,
  method: VerificationMethod,
  result: VerificationResult,
  ipHash: string | null,
) {
  try {
    await prisma.verificationEvent.create({ data: { certificateId, method, result, ipHash } });
  } catch (err) {
    // Statistics must never block a verifier from getting an answer
    logger.error({ err }, 'Could not record verification event');
  }
}

export type PublicLookup = { code: string } | { fileHash: string };

/**
 * Looks a certificate up for a public verifier and records one verification event. Every
 * lookup runs the same query and insert, whatever the outcome, so responses don't differ in timing.
 */
export async function verifyPublicly(
  lookup: PublicLookup,
  method: VerificationMethod,
  ipHash: string | null,
): Promise<PublicVerificationResponse> {
  const row = await prisma.certificate.findUnique({ where: lookup, select: publicSelect });
  const result = decide(row);
  await recordEvent(row?.id ?? null, method, result, ipHash);
  // Public only once anchored: pending/failed certificates, and ones revoked before they were
  // ever anchored, have no blockchain record and are reported exactly like unknown IDs.
  if (!row || row.anchoredAt === null || result === 'NOT_FOUND' || result === 'PENDING') {
    throw notFound(NO_MATCH_MESSAGE);
  }
  return { certificate: toPublicCertificate(row, result) };
}

/** Enforces the retention period: erases verifier IP hashes older than 90 days. */
export async function purgeExpiredVerifierIpHashes(now = new Date()): Promise<number> {
  const cutoff = addDays(now, -VERIFICATION_IP_RETENTION_DAYS);
  const { count } = await prisma.verificationEvent.updateMany({
    where: { createdAt: { lt: cutoff }, ipHash: { not: null } },
    data: { ipHash: null },
  });
  return count;
}
