import { z } from 'zod';
import { walletProofSchema } from './auth';
import { emailSchema, passwordSchema, personNameSchema } from './common';

/** Student sign-up: a personal account with no institution and no administrative rights. */
export const studentRegisterSchema = z.object({
  name: personNameSchema,
  email: emailSchema,
  password: passwordSchema,
});
export type StudentRegisterInput = z.infer<typeof studentRegisterSchema>;

export const walletStudentRegisterSchema = z.object({
  name: personNameSchema,
  email: emailSchema,
  proof: walletProofSchema,
});
export type WalletStudentRegisterInput = z.infer<typeof walletStudentRegisterSchema>;

/** Claim tokens are 32 random bytes encoded as base64url (43 characters). */
export const claimTokenSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{43}$/, 'This claim link is not valid');
export const redeemClaimSchema = z.object({ token: claimTokenSchema });

export const studentCertificateQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  status: z.enum(['active', 'revoked', 'expired', 'pending']).optional(),
  institutionId: z.uuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(12),
});
export type StudentCertificateQuery = z.infer<typeof studentCertificateQuerySchema>;

export type StudentCertificateState = 'active' | 'revoked' | 'expired' | 'pending';

export interface StudentSummary {
  total: number;
  active: number;
  revoked: number;
  expired: number;
  pending: number;
  institutions: { id: string; name: string }[];
}

export interface StudentCertificate {
  id: string;
  code: string;
  title: string;
  /** The student's own name as printed on the certificate (used only if they opt in to share it). */
  recipientName: string;
  description: string | null;
  grade: string | null;
  issueDate: string;
  expiryDate: string | null;
  state: StudentCertificateState;
  /** `verified`: approved, not suspended and not a sandbox right now */
  institution: {
    id: string;
    name: string;
    demo: boolean;
    verified: boolean;
    profileSlug: string | null;
  };
  /** Name of the test network the certificate is anchored on; null on a production network. */
  testNetwork?: string | null;
  verifyUrl: string;
  pdfReady: boolean;
  anchored: boolean;
  revokedAt: string | null;
}

export interface ClaimInvitationView {
  id: string;
  state: 'ACTIVE' | 'USED' | 'EXPIRED' | 'INVALIDATED';
  expiresAt: string;
  createdAt: string;
}

export interface ClaimPreview {
  institutionName: string;
  expiresAt: string;
  /** The address the invitation was issued to, partly hidden (for example a***@example.com). */
  emailHint: string;
}
