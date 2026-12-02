import { z } from 'zod';
import { PDF_TEXT_REGEX } from './certificates';
import { uuidSchema } from './common';

export const BADGE_STYLES = ['shield', 'hexagon', 'circle', 'ribbon'] as const;
export const BADGE_ICONS = [
  'award',
  'star',
  'book',
  'code',
  'flask',
  'rocket',
  'heart',
  'globe',
] as const;
export const BADGE_CATEGORIES = [
  'Technical',
  'Leadership',
  'Communication',
  'Research',
  'Creative',
  'Professional',
  'Community',
  'Other',
] as const;
export type BadgeStyle = (typeof BADGE_STYLES)[number];
export type BadgeIcon = (typeof BADGE_ICONS)[number];

export const BADGE_LIMITS = {
  maxImageBytes: 512 * 1024,
  minImageSide: 128,
  maxImageSide: 2048,
  maxBadgesPerInstitution: 100,
  maxAwardBatch: 50,
  maxValidityDays: 3650,
} as const;

const text = (min: number, max: number) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .regex(PDF_TEXT_REGEX, 'Use plain letters, numbers and punctuation only');
const colour = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a six digit hex colour like #0f766e');

export const badgeFieldsSchema = z.object({
  name: text(2, 100),
  description: text(10, 1000),
  category: z.enum(BADGE_CATEGORIES),
  criteria: text(10, 2000),
  style: z.enum(BADGE_STYLES),
  icon: z.enum(BADGE_ICONS),
  color: colour,
  /** Uploaded emblem (PNG/JPEG) shown in place of the icon */
  imageAssetId: uuidSchema.nullable().default(null),
  /** Days an award stays valid; null = never expires */
  validityDays: z.number().int().min(1).max(BADGE_LIMITS.maxValidityDays).nullable().default(null),
});
export const createBadgeSchema = badgeFieldsSchema;
export const updateBadgeSchema = badgeFieldsSchema.partial().extend({
  status: z.enum(['ACTIVE', 'ARCHIVED']).optional(),
});
export const awardBadgeSchema = z.object({
  recipientIds: z.array(uuidSchema).min(1).max(BADGE_LIMITS.maxAwardBatch),
  /** Existing issued certificate of the same recipient that backs this badge (single award only) */
  certificateId: uuidSchema.optional(),
});
export const revokeBadgeAwardSchema = z.object({ reason: text(3, 500) });
export const badgeConsentSchema = z.object({ consent: z.boolean() });
export const badgeCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^BG-[A-Z0-9]{4}(-[A-Z0-9]{4}){3}$/, 'Invalid badge ID');

export type BadgeAwardState = 'active' | 'expired' | 'revoked';

export interface BadgeDesign {
  style: BadgeStyle;
  icon: BadgeIcon;
  color: string;
  /** Public URL path of the uploaded emblem, if any */
  imageUrl: string | null;
}

export interface BadgeDefinitionView extends BadgeDesign {
  id: string;
  name: string;
  description: string;
  category: string;
  criteria: string;
  imageAssetId: string | null;
  validityDays: number | null;
  status: 'ACTIVE' | 'ARCHIVED';
  awardCount: number;
  createdAt: string;
}

export interface BadgeAwardView {
  id: string;
  verifyId: string;
  recipientId: string;
  recipientName: string;
  recipientEmail: string;
  certificateId: string | null;
  certificateCode: string | null;
  state: BadgeAwardState;
  awardedAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
  revocationReason: string | null;
}

export interface LinkedCertificateEvidence {
  code: string;
  title: string;
  status: 'ISSUED' | 'REVOKED' | 'PENDING' | 'FAILED';
  expired: boolean;
  anchored: boolean;
  chainId: number | null;
  contractAddress: string | null;
  txHash: string | null;
  blockNumber: string | null;
  anchoredAt: string | null;
}

/** What the public verification page and a student's own wallet may see */
export interface PublicBadge extends BadgeDesign {
  verifyId: string;
  name: string;
  description: string;
  category: string;
  criteria: string;
  state: BadgeAwardState;
  /** Why it is not active: revoked by the issuer, expired, or its linked certificate was revoked */
  stateReason: string | null;
  awardedAt: string;
  expiresAt: string | null;
  /** Recipient shown only as first name + last initial: no email or full name */
  recipientLabel: string;
  /** `verified`: approved, not suspended and not a sandbox right now */
  institution: { name: string; slug: string | null; isDemo: boolean; verified: boolean };
  demo: boolean;
  linkedCertificate: LinkedCertificateEvidence | null;
  /** The badge record itself is a database record: it is never anchored on a blockchain */
  badgeEvidence: { anchored: false; note: string };
}

export interface StudentBadge extends PublicBadge {
  id: string;
  shareConsent: boolean;
  /** Active, from a verified institution and consented: only then may it be promoted */
  canShare: boolean;
}

export const BADGE_EVIDENCE_NOTE =
  'This badge is an off-chain record kept by the issuing institution and is not itself anchored on a blockchain. Only the linked certificate, if any, carries blockchain evidence.';

/** "Priya Sharma" -> "Priya S." */
export function maskName(full: string): string {
  const parts = full.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'Recipient';
  if (parts.length === 1) return parts[0]!;
  return `${parts[0]} ${parts[parts.length - 1]![0]!.toUpperCase()}.`;
}
