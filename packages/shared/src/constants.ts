export const APP_NAME = 'CertiChain';

export const ROLES = ['PLATFORM_ADMIN', 'INSTITUTION_ADMIN', 'ISSUER', 'STUDENT'] as const;
export type Role = (typeof ROLES)[number];

/** Roles that belong to an institution (and can be invited). */
export const INSTITUTION_ROLES = ['INSTITUTION_ADMIN', 'ISSUER'] as const;
export type InstitutionRole = (typeof INSTITUTION_ROLES)[number];

export const USER_STATUSES = ['ACTIVE', 'DISABLED'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

export const INSTITUTION_STATUSES = ['PENDING', 'APPROVED', 'SUSPENDED', 'REJECTED'] as const;
export type InstitutionStatus = (typeof INSTITUTION_STATUSES)[number];

export const CERTIFICATE_STATUSES = ['PENDING', 'ISSUED', 'FAILED', 'REVOKED'] as const;
export type CertificateStatus = (typeof CERTIFICATE_STATUSES)[number];

export const AUDIT_ACTIONS = [
  'AUTH_LOGIN_SUCCEEDED',
  'AUTH_LOGIN_FAILED',
  'AUTH_ACCOUNT_LOCKED',
  'AUTH_LOGOUT',
  'AUTH_PASSWORD_CHANGED',
  'INSTITUTION_REGISTERED',
  'INSTITUTION_UPDATED',
  'INSTITUTION_STATUS_CHANGED',
  'INSTITUTION_VERIFICATION_RECORDED',
  'INSTITUTION_IDENTITY_CHANGED',
  'USER_INVITED',
  'USER_UPDATED',
  'INVITATION_ACCEPTED',
  'INVITATION_REVOKED',
  'RECIPIENT_CREATED',
  'RECIPIENT_UPDATED',
  'RECIPIENT_DELETED',
  'TEMPLATE_CREATED',
  'TEMPLATE_UPDATED',
  'TEMPLATE_DELETED',
  'CERTIFICATE_ISSUED',
  'CERTIFICATE_REVOKED',
  'CERTIFICATE_REISSUED',
  'CERTIFICATE_ANCHORED',
  'CERTIFICATE_ANCHOR_FAILED',
  'CERTIFICATE_ANCHOR_RETRIED',
  'CERTIFICATE_REVOCATION_ANCHORED',
  'BATCH_VALIDATED',
  'BATCH_CONFIRMED',
  'AUTH_WALLET_LOGIN_SUCCEEDED',
  'AUTH_WALLET_LOGIN_FAILED',
  'AUTH_PASSWORD_SET',
  'WALLET_LINKED',
  'WALLET_UNLINKED',
  'WALLET_PERMISSION_REQUESTED',
  'WALLET_PERMISSION_CHANGED',
  'INSTITUTION_SIGNING_MODE_CHANGED',
  'INSTITUTION_SUSPENSION_SYNCED',
  'INSTITUTION_DEMO_APPROVED',
  'CERTIFICATE_ATTESTATION_ISSUED',
  'CERTIFICATE_SIGNATURE_SUBMITTED',
  'STUDENT_REGISTERED',
  'CLAIM_INVITATION_CREATED',
  'CLAIM_INVITATION_INVALIDATED',
  'CLAIM_REDEEMED',
  'CLAIM_REJECTED',
  'BADGE_CREATED',
  'BADGE_UPDATED',
  'BADGE_AWARDED',
  'BADGE_REVOKED',
  'BADGE_SHARE_CONSENT',
  'AUTH_EMAIL_VERIFIED',
  'AUTH_PASSWORD_RESET_REQUESTED',
  'AUTH_PASSWORD_RESET',
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 128;
export const MAX_PAGE_SIZE = 100;

export interface HealthResponse {
  status: 'ok' | 'degraded';
  service: string;
  version: string;
  database: 'ok' | 'error';
  /** How email is delivered: smtp (real), console (simulated, development only) or disabled */
  email?: 'smtp' | 'console' | 'disabled';
  blockchain: {
    enabled: boolean;
    chainId: number | null;
    registryAddress: string | null;
    /** Live read-only probe of the configured RPC (null when blockchain is not configured) */
    reachable?: boolean | null;
  };
  time: string;
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export interface Paginated<T> {
  data: T[];
  page: number;
  pageSize: number;
  total: number;
}
