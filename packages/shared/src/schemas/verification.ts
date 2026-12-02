import { z } from 'zod';
import type { PublicInstitutionStanding } from './institutionProfile';

// ───────────────────────────── Public verification ─────────────────────────────

/** SHA-256 of a certificate PDF as anchored on-chain: 0x + 64 lowercase hex characters. */
export const fileHashSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^0x[0-9a-f]{64}$/, 'Invalid file fingerprint');

/** `via=qr` marks lookups that arrived from a certificate's QR code / share link. */
export const publicVerificationQuerySchema = z.object({
  via: z.enum(['qr']).optional(),
});

/** Statuses a public lookup can report. Pending/failed/unknown are indistinguishable 404s. */
export const PUBLIC_CERTIFICATE_STATUSES = ['VALID', 'EXPIRED', 'REVOKED'] as const;
export type PublicCertificateStatus = (typeof PUBLIC_CERTIFICATE_STATUSES)[number];

/**
 * The complete public view of a certificate. This is an allowlist: recipient email, grade,
 * description, reference numbers, revocation reasons and internal IDs are never included.
 */
export interface PublicCertificate {
  /** The certificate's public ID, as printed on the PDF. */
  code: string;
  status: PublicCertificateStatus;
  recipientName: string;
  title: string;
  institutionName: string;
  /** Public profile address, only when the institution has opted in to a public profile */
  institutionSlug: string | null;
  /**
   * The institution's current standing in CertiChain's records. The blockchain proves integrity
   * only; without VERIFIED here a record must not be presented as a genuine credential.
   */
  institutionStanding: PublicInstitutionStanding;
  /** True for records from a sandbox (Demo Mode) institution: unverified test data, not a real credential. */
  demo: boolean;
  /** The chain and registry contract holding this record (null if unknown). */
  registry: { chainId: number; address: string } | null;
  /** YYYY-MM-DD */
  issueDate: string;
  /** YYYY-MM-DD, or null when the certificate does not expire. */
  expiryDate: string | null;
}

export interface PublicVerificationResponse {
  certificate: PublicCertificate;
}
