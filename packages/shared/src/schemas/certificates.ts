import { z } from 'zod';
import { CERTIFICATE_STATUSES } from '../constants';
import { emailSchema, paginationSchema, searchSchema, uuidSchema } from './common';

// ─────────────────────────────── Constants ───────────────────────────────

/** 31 unambiguous characters (no 0/O, 1/I/L). */
export const CERTIFICATE_CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
/** CC- followed by 4 groups of 4 (~79 bits of randomness). */
export const CERTIFICATE_CODE_REGEX = /^CC-[2-9A-HJKMNP-Z]{4}(-[2-9A-HJKMNP-Z]{4}){3}$/;

export const TEMPLATE_LAYOUTS = ['CLASSIC', 'MODERN', 'MINIMAL', 'CUSTOM'] as const;
export type TemplateLayout = (typeof TEMPLATE_LAYOUTS)[number];

export const BATCH_STATUSES = [
  'VALIDATED',
  'PROCESSING',
  'COMPLETED',
  'PARTIAL',
  'FAILED',
] as const;

export const CSV_MAX_ROWS = 1000;
export const CSV_MAX_BYTES = 2 * 1024 * 1024;
export const CSV_REQUIRED_COLUMNS = [
  'recipient_name',
  'recipient_email',
  'title',
  'issue_date',
] as const;
export const CSV_OPTIONAL_COLUMNS = [
  'description',
  'grade',
  'expiry_date',
  'external_ref',
] as const;
export const CSV_COLUMNS = [...CSV_REQUIRED_COLUMNS, ...CSV_OPTIONAL_COLUMNS] as const;

export const EXPIRING_SOON_DAYS = 30;

// ─────────────────────────────── Primitives ──────────────────────────────

/**
 * Characters the certificate PDF fonts can render (Latin-1 plus common typographic marks).
 * Text outside this set is rejected up front rather than printed incorrectly.
 */
export const PDF_TEXT_REGEX =
  /^[\n\x20-\x7E\xA0-\xFF\u2013\u2014\u2018\u2019\u201C\u201D\u2022\u2026\u20AC]*$/;
export const PDF_TEXT_MESSAGE = 'Contains characters that cannot be printed on the certificate';
const printable = (schema: z.ZodString) => schema.regex(PDF_TEXT_REGEX, PDF_TEXT_MESSAGE);

const blankToUndefined = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);
const blankToNull = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? null : v);

/** Calendar date as YYYY-MM-DD (validated as a real date). */
export const dateOnlySchema = z
  .string({ error: 'Date is required' })
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the format YYYY-MM-DD')
  .refine((s) => {
    const d = new Date(`${s}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
  }, 'Enter a valid date');

export const todayUtc = () => new Date().toISOString().slice(0, 10);

export const recipientNameSchema = printable(z.string({ error: 'Recipient name is required' }))
  .trim()
  .min(2, 'Recipient name must be at least 2 characters')
  .max(200, 'Recipient name must be at most 200 characters');

export const certificateTitleSchema = printable(z.string({ error: 'Title is required' }))
  .trim()
  .min(3, 'Title must be at least 3 characters')
  .max(200, 'Title must be at most 200 characters');

const optionalText = (max: number, label: string) =>
  z.preprocess(
    blankToNull,
    printable(z.string())
      .trim()
      .max(max, `${label} must be at most ${max} characters`)
      .nullable()
      .optional(),
  );

export const descriptionSchema = optionalText(1000, 'Description');
export const gradeSchema = optionalText(50, 'Grade');
export const externalRefSchema = optionalText(100, 'Reference');

export const certificateCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(CERTIFICATE_CODE_REGEX, 'Invalid certificate ID');

const optionalDate = z.preprocess(blankToNull, dateOnlySchema.nullable().optional());

/** Shared date rules: no future issue dates; expiry strictly after issue. */
function checkDates(v: { issueDate?: string; expiryDate?: string | null }, ctx: z.RefinementCtx) {
  if (v.issueDate && v.issueDate > todayUtc()) {
    ctx.addIssue({
      code: 'custom',
      path: ['issueDate'],
      message: 'Issue date cannot be in the future',
    });
  }
  if (v.issueDate && v.expiryDate && v.expiryDate <= v.issueDate) {
    ctx.addIssue({
      code: 'custom',
      path: ['expiryDate'],
      message: 'Expiry date must be after the issue date',
    });
  }
}

// ─────────────────────────────── Recipients ──────────────────────────────

export const createRecipientSchema = z.object({
  fullName: recipientNameSchema,
  email: emailSchema,
  externalRef: externalRefSchema,
});
export type CreateRecipientInput = z.infer<typeof createRecipientSchema>;

export const updateRecipientSchema = createRecipientSchema
  .partial()
  .refine((v) => Object.values(v).some((x) => x !== undefined), 'Provide at least one field');
export type UpdateRecipientInput = z.infer<typeof updateRecipientSchema>;

export const recipientListQuerySchema = paginationSchema.extend({ search: searchSchema });

// ─────────────────────────────── Templates ───────────────────────────────

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a hex color like #0f1b3d');

export const templateConfigSchema = z.object({
  primaryColor: hexColor.default('#0f1b3d'),
  accentColor: hexColor.default('#0d9488'),
  heading: printable(z.string()).trim().max(60).optional(),
  footerText: printable(z.string()).trim().max(200).optional(),
  signatories: z
    .array(
      z.object({
        name: printable(z.string()).trim().min(2).max(80),
        title: printable(z.string()).trim().min(2).max(80),
      }),
    )
    .max(3, 'At most 3 signatories')
    .default([]),
});
export type TemplateConfig = z.infer<typeof templateConfigSchema>;

export const createTemplateSchema = z.object({
  name: z.string().trim().min(2).max(120),
  layout: z.enum(TEMPLATE_LAYOUTS),
  config: templateConfigSchema.default({
    primaryColor: '#0f1b3d',
    accentColor: '#0d9488',
    signatories: [],
  }),
  isDefault: z.boolean().default(false),
  /** Custom designs (validated against designSchema by the server) */
  design: z.unknown().optional(),
});
export type CreateTemplateInput = z.infer<typeof createTemplateSchema>;

export const updateTemplateSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    layout: z.enum(TEMPLATE_LAYOUTS).optional(),
    config: templateConfigSchema.optional(),
    design: z.unknown().optional(),
    isDefault: z.literal(true).optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), 'Provide at least one field');
export type UpdateTemplateInput = z.infer<typeof updateTemplateSchema>;

// ────────────────────────────── Certificates ─────────────────────────────

export const createCertificateSchema = z
  .object({
    recipientId: uuidSchema.optional(),
    recipient: createRecipientSchema.optional(),
    templateId: uuidSchema.optional(),
    title: certificateTitleSchema,
    description: descriptionSchema,
    grade: gradeSchema,
    issueDate: dateOnlySchema,
    expiryDate: optionalDate,
  })
  .superRefine((v, ctx) => {
    if (!v.recipientId === !v.recipient) {
      ctx.addIssue({
        code: 'custom',
        path: ['recipientId'],
        message: 'Choose an existing recipient or enter a new one',
      });
    }
    checkDates(v, ctx);
  });
export type CreateCertificateInput = z.infer<typeof createCertificateSchema>;

export const revokeCertificateSchema = z.object({
  reason: z
    .string({ error: 'A reason is required' })
    .trim()
    .min(5, 'Reason must be at least 5 characters')
    .max(500, 'Reason must be at most 500 characters'),
});

/** Corrections applied to the new certificate; anything omitted is copied from the original. */
export const reissueCertificateSchema = z
  .object({
    reason: revokeCertificateSchema.shape.reason,
    recipientName: recipientNameSchema.optional(),
    title: certificateTitleSchema.optional(),
    description: descriptionSchema,
    grade: gradeSchema,
    issueDate: dateOnlySchema.optional(),
    expiryDate: optionalDate,
    templateId: uuidSchema.optional(),
  })
  .superRefine(checkDates);
export type ReissueCertificateInput = z.infer<typeof reissueCertificateSchema>;

export const CERTIFICATE_SORT_FIELDS = [
  'createdAt',
  'issueDate',
  'expiryDate',
  'recipientName',
  'title',
] as const;

export const certificateListQuerySchema = paginationSchema.extend({
  search: searchSchema,
  status: z.enum(CERTIFICATE_STATUSES).optional(),
  expiry: z.enum(['EXPIRED', 'EXPIRING_SOON', 'NOT_EXPIRED', 'NO_EXPIRY']).optional(),
  recipientId: uuidSchema.optional(),
  templateId: uuidSchema.optional(),
  batchId: uuidSchema.optional(),
  issuedFrom: z.preprocess(blankToUndefined, dateOnlySchema.optional()),
  issuedTo: z.preprocess(blankToUndefined, dateOnlySchema.optional()),
  sort: z.enum(CERTIFICATE_SORT_FIELDS).default('createdAt'),
  order: z.enum(['asc', 'desc']).default('desc'),
});
export type CertificateListQuery = z.infer<typeof certificateListQuerySchema>;

// ─────────────────────────────── Bulk (CSV) ──────────────────────────────

export const csvRowSchema = z
  .object({
    recipient_name: recipientNameSchema,
    recipient_email: emailSchema,
    title: certificateTitleSchema,
    issue_date: dateOnlySchema,
    description: descriptionSchema,
    grade: gradeSchema,
    expiry_date: optionalDate,
    external_ref: externalRefSchema,
  })
  .superRefine((v, ctx) => {
    if (v.issue_date > todayUtc()) {
      ctx.addIssue({
        code: 'custom',
        path: ['issue_date'],
        message: 'Issue date cannot be in the future',
      });
    }
    if (v.expiry_date && v.expiry_date <= v.issue_date) {
      ctx.addIssue({
        code: 'custom',
        path: ['expiry_date'],
        message: 'Expiry date must be after the issue date',
      });
    }
  });
export type CsvRow = z.infer<typeof csvRowSchema>;

export const batchValidateFieldsSchema = z.object({
  templateId: z.preprocess(blankToUndefined, uuidSchema.optional()),
});

export const confirmBatchSchema = z.object({ skipInvalid: z.boolean().default(false) });

export const batchListQuerySchema = paginationSchema;
