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

/** Invitation tokens are 32 random bytes encoded as base64url (43 chars). */
export const invitationTokenSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{43}$/, 'Invalid invitation link');
