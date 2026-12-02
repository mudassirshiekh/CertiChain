import type { Prisma } from '../generated/prisma/client';

/** Safe user fields for API responses. Never includes password hashes or lockout internals. */
export const userSelect = {
  id: true,
  name: true,
  email: true,
  role: true,
  status: true,
  institutionId: true,
  emailVerifiedAt: true,
  lastLoginAt: true,
  createdAt: true,
} satisfies Prisma.UserSelect;

/** Institution fields for API responses (logo bytes are served separately). */
export const institutionSelect = {
  id: true,
  name: true,
  slug: true,
  contactEmail: true,
  website: true,
  description: true,
  logoMimeType: true,
  publicProfileEnabled: true,
  publicProfileEnabledAt: true,
  status: true,
  statusReason: true,
  onchainIssuerId: true,
  isDemo: true,
  onchainSuspended: true,
  approvedAt: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.InstitutionSelect;

export const invitationSelect = {
  id: true,
  email: true,
  role: true,
  expiresAt: true,
  acceptedAt: true,
  revokedAt: true,
  createdAt: true,
  invitedBy: { select: { id: true, name: true } },
} satisfies Prisma.InvitationSelect;

export function invitationState(inv: {
  acceptedAt: Date | null;
  revokedAt: Date | null;
  expiresAt: Date;
}): 'PENDING' | 'ACCEPTED' | 'REVOKED' | 'EXPIRED' {
  if (inv.acceptedAt) return 'ACCEPTED';
  if (inv.revokedAt) return 'REVOKED';
  if (inv.expiresAt.getTime() <= Date.now()) return 'EXPIRED';
  return 'PENDING';
}
