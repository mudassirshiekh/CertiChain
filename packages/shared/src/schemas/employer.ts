import { z } from 'zod';
import type { SecurityAnalysis } from './analysis';
import { certificateCodeSchema } from './certificates';
import type { PublicInstitutionStanding } from './institutionProfile';
import { fileHashSchema } from './verification';

/** One request checks at most this many credentials (bulk runs are cheap for us, not free). */
export const EMPLOYER_MAX_ITEMS = 50;

export const employerItemSchema = z
  .object({
    /** The verifier's own label (for example a file name). Echoed back, never stored. */
    label: z.string().trim().max(80).optional(),
    code: certificateCodeSchema.optional(),
    /** SHA-256 of a PDF, computed on the verifier's device. The PDF itself is never uploaded. */
    fileHash: fileHashSchema.optional(),
  })
  .refine((v) => v.code || v.fileHash, 'Provide a certificate ID, a PDF fingerprint, or both');

export const employerVerifySchema = z.object({
  items: z.array(employerItemSchema).min(1).max(EMPLOYER_MAX_ITEMS),
});
export type EmployerVerifyInput = z.infer<typeof employerVerifySchema>;

/**
 * What an employer should conclude for one credential. Sandbox (Demo) credentials are never VALID.
 * INCONCLUSIVE means "could not be checked right now": it is never a pass and never an accusation.
 */
export const EMPLOYER_STATUSES = [
  'VALID',
  'DEMO',
  'REVOKED',
  'EXPIRED',
  'MODIFIED',
  'PENDING',
  'UNKNOWN',
  'INCONCLUSIVE',
] as const;
export type EmployerStatus = (typeof EMPLOYER_STATUSES)[number];

export interface EmployerResult {
  index: number;
  /** The verifier's own label, echoed back */
  label: string | null;
  /** What was supplied (the ID as typed, or null for a PDF-only check) */
  inputCode: string | null;
  pdfProvided: boolean;
  status: EmployerStatus;
  /** True only when a supplied PDF fingerprint matched the registered original */
  pdfMatched: boolean;
  /** Null when the check itself failed (status is then INCONCLUSIVE) */
  analysis: SecurityAnalysis | null;
  /** Certificate ID resolved from the record (may differ from the input for a PDF-only check) */
  code: string | null;
  institution: {
    name: string;
    standing: PublicInstitutionStanding;
    /** Public profile address, only when the institution published one */
    profileSlug: string | null;
  } | null;
  /** Where the record lives and the transactions CertiChain recorded for it (checked by the analysis) */
  chain: {
    chainId: number;
    registryAddress: string;
    issueTxHash: string | null;
    revokeTxHash: string | null;
  } | null;
  /** Plain-language reason when the check could not complete */
  error: string | null;
}

export interface EmployerBatchResponse {
  generatedAt: string;
  results: EmployerResult[];
  summary: Record<EmployerStatus, number>;
  limitations: string[];
}
