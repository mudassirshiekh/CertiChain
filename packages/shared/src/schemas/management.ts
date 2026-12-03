import { z } from 'zod';
import {
  AUDIT_ACTIONS,
  INSTITUTION_ROLES,
  INSTITUTION_STATUSES,
  USER_STATUSES,
} from '../constants';
import { institutionNameSchema } from './auth';
import { emailSchema, paginationSchema, searchSchema, uuidSchema, websiteSchema } from './common';

// ── Institution (self-service) ──
export const updateInstitutionSchema = z
  .object({
    name: institutionNameSchema.optional(),
    contactEmail: emailSchema.optional(),
    website: z.union([websiteSchema, z.null()]).optional(),
    /** Public profile text (shown only when the profile is published) */
    description: z.union([z.string().trim().max(1000), z.null()]).optional(),
    /** Publish or unpublish the public profile page */
    publicProfileEnabled: z.boolean().optional(),
    /** Required when publishing: the admin confirms what becomes public */
    acknowledgePublic: z.boolean().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), 'Provide at least one field');
export type UpdateInstitutionInput = z.infer<typeof updateInstitutionSchema>;

// ── Platform admin ──
export const institutionListQuerySchema = paginationSchema.extend({
  status: z.enum(INSTITUTION_STATUSES).optional(),
  search: searchSchema,
});

/** How a platform admin confirmed, outside CertiChain, who the institution is. */
export const VERIFICATION_METHODS = [
  'OFFICIAL_DOMAIN_EMAIL',
  'ACCREDITATION_REGISTER',
  'REGISTRATION_DOCUMENT',
  'PHONE_CALLBACK',
  'OTHER',
] as const;
export type VerificationMethod = (typeof VERIFICATION_METHODS)[number];

/** Kept in the platform-only audit trail; never shown to the institution or the public. */
export const verificationEvidenceSchema = z.object({
  method: z.enum(VERIFICATION_METHODS),
  note: z.string().trim().min(20, 'Describe what you checked (at least 20 characters)').max(1000),
  reference: z.string().trim().max(300).optional(),
});
export type VerificationEvidence = z.infer<typeof verificationEvidenceSchema>;

export const updateInstitutionStatusSchema = z
  .object({
    status: z.enum(['APPROVED', 'SUSPENDED', 'REJECTED']),
    reason: z.string().trim().max(500).optional(),
    /** Required when approving a non-demo institution */
    evidence: verificationEvidenceSchema.optional(),
    /** The details the admin reviewed: approval is refused if they have changed since */
    reviewed: z
      .object({
        name: z.string(),
        contactEmail: z.string(),
        website: z.string().nullable(),
      })
      .optional(),
  })
  .refine((v) => v.status === 'APPROVED' || (v.reason && v.reason.length >= 3), {
    path: ['reason'],
    message: 'A reason is required when suspending or rejecting',
  });
export type UpdateInstitutionStatusInput = z.infer<typeof updateInstitutionStatusSchema>;

/** A platform admin's reviewed change to a verified institution's identity. */
export const verifiedIdentityChangeSchema = z
  .object({
    name: institutionNameSchema.optional(),
    contactEmail: emailSchema.optional(),
    website: z.union([websiteSchema, z.null()]).optional(),
    evidence: verificationEvidenceSchema,
  })
  .refine(
    (v) => v.name !== undefined || v.contactEmail !== undefined || v.website !== undefined,
    'Provide at least one field to change',
  );
export type VerifiedIdentityChangeInput = z.infer<typeof verifiedIdentityChangeSchema>;

// ── Users & invitations ──
export const userListQuerySchema = paginationSchema.extend({
  role: z.enum(INSTITUTION_ROLES).optional(),
  status: z.enum(USER_STATUSES).optional(),
  search: searchSchema,
});

export const updateUserSchema = z
  .object({
    role: z.enum(INSTITUTION_ROLES).optional(),
    status: z.enum(USER_STATUSES).optional(),
  })
  .refine((v) => v.role !== undefined || v.status !== undefined, 'Provide role or status');
export type UpdateUserInput = z.infer<typeof updateUserSchema>;

export const createInvitationSchema = z.object({
  email: emailSchema,
  role: z.enum(INSTITUTION_ROLES),
});
export type CreateInvitationInput = z.infer<typeof createInvitationSchema>;

export const invitationListQuerySchema = paginationSchema.extend({
  status: z.enum(['PENDING', 'ACCEPTED', 'REVOKED', 'EXPIRED']).optional(),
});

// ── Audit log ──
export const auditLogQuerySchema = paginationSchema
  .extend({
    action: z.enum(AUDIT_ACTIONS).optional(),
    actorUserId: uuidSchema.optional(),
    institutionId: uuidSchema.optional(),
    from: z.coerce.date().optional(),
    to: z.coerce.date().optional(),
  })
  .refine((v) => !v.from || !v.to || v.from <= v.to, {
    path: ['to'],
    message: '"to" must be after "from"',
  });

export const idParamSchema = z.object({ id: uuidSchema });
