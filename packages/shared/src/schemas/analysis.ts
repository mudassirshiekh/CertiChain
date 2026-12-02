import { z } from 'zod';
import { certificateCodeSchema } from './certificates';
import { fileHashSchema } from './verification';

/**
 * Certificate Security Analysis. An evidence summary, not a legal finding: every check carries its
 * own status and evidence, and the verdict follows from those checks (no scores or percentages).
 * `UNKNOWN` never means fraud: it only says this system holds no matching record.
 */
export type CheckStatus = 'PASSED' | 'FAILED' | 'WARNING' | 'UNAVAILABLE' | 'NOT_CHECKED';

export type AnalysisVerdict =
  | 'ORIGINAL' // ID and PDF both match the registered record, not revoked or expired
  | 'REGISTERED_ID_ONLY' // ID is registered and valid; no PDF was compared
  | 'MODIFIED' // the PDF does not match the registered original
  | 'REVOKED'
  | 'EXPIRED'
  | 'PENDING' // known to CertiChain, not yet confirmed on the blockchain
  | 'UNKNOWN' // no matching record here (not a finding of fraud)
  | 'INCONSISTENT' // CertiChain's record and the chain disagree
  | 'INCONCLUSIVE'; // the blockchain could not be read: no verdict either way

export interface AnalysisCheck {
  id:
    | 'record'
    | 'registration'
    | 'receipt'
    | 'events'
    | 'registry'
    | 'pdf'
    | 'revocation'
    | 'expiry'
    | 'issuer'
    | 'authorization';
  title: string;
  status: CheckStatus;
  /** One plain-language sentence for a non-technical reader. */
  explanation: string;
  /** Short facts the status rests on (public chain data and fingerprints only). */
  evidence: string[];
}

export interface SecurityAnalysis {
  /** What the verifier supplied: an ID, a PDF fingerprint (computed on their device), or both. */
  inputs: { certificateId: boolean; pdfFingerprint: boolean };
  verdict: AnalysisVerdict;
  headline: string;
  summary: string;
  demo: boolean;
  code: string | null;
  institutionName: string | null;
  checks: AnalysisCheck[];
  /** Counts of recorded verifier reports for this certificate (no reporter details). */
  reports: number;
  generatedAt: string;
  disclaimer: string;
}

export const analysisQuerySchema = z
  .object({ code: certificateCodeSchema.optional(), fileHash: fileHashSchema.optional() })
  .refine((v) => v.code || v.fileHash, 'Provide a certificate ID, a PDF fingerprint, or both');

export const REPORT_REASONS = [
  'MODIFIED_PDF',
  'UNEXPECTED_CERTIFICATE',
  'WRONG_DETAILS',
  'OTHER',
] as const;

export const suspiciousReportSchema = z
  .object({
    code: certificateCodeSchema.optional(),
    fileHash: fileHashSchema.optional(),
    reason: z.enum(REPORT_REASONS),
    note: z.string().trim().max(300).optional(),
  })
  .refine((v) => v.code || v.fileHash, 'Provide a certificate ID, a PDF fingerprint, or both');

export interface SuspiciousReportResult {
  received: true;
  /** True when this verifier already reported the same subject recently (nothing new was stored). */
  duplicate: boolean;
}

/** Real demo certificates the public Blockchain Lab may show (sandbox records only; codes, no personal data). */
export interface LabExample {
  code: string;
  status: 'ISSUED' | 'REVOKED';
  chainId: number | null;
  institutionName: string;
}
