import { z } from 'zod';
import { PDF_TEXT_MESSAGE, PDF_TEXT_REGEX } from './certificates';
import { emailSchema, passwordSchema, personNameSchema, websiteSchema } from './common';

export const institutionNameSchema = z
  .string({ error: 'Institution name is required' })
  .trim()
  .min(2, 'Institution name must be at least 2 characters')
  .max(200, 'Institution name must be at most 200 characters')
  .regex(PDF_TEXT_REGEX, PDF_TEXT_MESSAGE);

export const registerSchema = z.object({
  institution: z.object({
    name: institutionNameSchema,
    contactEmail: emailSchema,
    website: websiteSchema,
  }),
  admin: z.object({
    name: personNameSchema,
    email: emailSchema,
    password: passwordSchema,
  }),
});
export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.object({
  email: emailSchema,
  // Do not apply the password policy on login: it would leak policy changes and block old passwords
  password: z.string({ error: 'Password is required' }).min(1, 'Password is required').max(1024),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Current password is required').max(1024),
    newPassword: passwordSchema,
  })
  .refine((v) => v.currentPassword !== v.newPassword, {
    path: ['newPassword'],
    message: 'New password must be different from the current password',
  });
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

export const acceptInvitationSchema = z.object({
  name: personNameSchema,
  password: passwordSchema,
});
export type AcceptInvitationInput = z.infer<typeof acceptInvitationSchema>;

// ─────────────────────────────── Wallet (MetaMask) ───────────────────────────────

/** 0x-prefixed EVM address, normalised to lower case for storage and comparison. */
export const walletAddressSchema = z
  .string({ error: 'Wallet address is required' })
  .trim()
  .regex(/^0x[0-9a-fA-F]{40}$/, 'Invalid wallet address')
  .transform((v) => v.toLowerCase());

export const walletChallengeSchema = z.object({
  address: walletAddressSchema,
  chainId: z.number({ error: 'Network is required' }).int().positive(),
  purpose: z.enum(['LOGIN', 'SIGNUP', 'LINK']),
});
export type WalletChallengeInput = z.infer<typeof walletChallengeSchema>;

/** A signed EIP-4361 message: exactly what the wallet signed, plus the 65-byte signature. */
export const walletProofSchema = z.object({
  message: z.string().min(1).max(2000),
  signature: z
    .string({ error: 'Signature is required' })
    .regex(/^0x[0-9a-fA-F]{130}$/, 'Invalid signature'),
});
export type WalletProofInput = z.infer<typeof walletProofSchema>;

/** Institution self-registration secured by a wallet instead of a password. */
export const walletRegisterSchema = z.object({
  proof: walletProofSchema,
  institution: registerSchema.shape.institution,
  admin: z.object({ name: personNameSchema, email: emailSchema }),
});
export type WalletRegisterInput = z.infer<typeof walletRegisterSchema>;

/** Invitation acceptance secured by a wallet instead of a password. */
export const walletAcceptInvitationSchema = z.object({
  name: personNameSchema,
  proof: walletProofSchema,
});
export type WalletAcceptInvitationInput = z.infer<typeof walletAcceptInvitationSchema>;

/** First password for a wallet-only account (requires recent sign-in). */
export const setPasswordSchema = z.object({ newPassword: passwordSchema });
export type SetPasswordInput = z.infer<typeof setPasswordSchema>;

/** Invitation tokens are 32 random bytes encoded as base64url (43 chars). */
export const invitationTokenSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{43}$/, 'Invalid invitation link');

// ── Email verification and recovery ──
export const forgotPasswordSchema = z.object({ email: emailSchema });
export const tokenParamSchema = z.object({
  token: z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'Invalid link'),
});
export const resetPasswordSchema = tokenParamSchema.extend({ password: passwordSchema });
