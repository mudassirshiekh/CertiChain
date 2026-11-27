/**
 * Response shapes returned by the CertiChain API (mirrors the API serializers).
 * Dates arrive as ISO strings; calendar dates as YYYY-MM-DD.
 */
import type {
  CertificateStatus,
  InstitutionRole,
  InstitutionStatus,
  Role,
  TemplateConfig,
  TemplateLayout,
  UserStatus,
} from '@certichain/shared';

export type { CertificateStatus, InstitutionStatus, Role, TemplateLayout, UserStatus };

export interface Paginated<T> {
  data: T[];
  page: number;
  pageSize: number;
  total: number;
}

export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
  status: UserStatus;
  institutionId: string | null;
  lastLoginAt: string | null;
  createdAt: string;
}

export interface Institution {
  id: string;
  name: string;
  slug: string;
  contactEmail: string;
  website: string | null;
  status: InstitutionStatus;
  statusReason: string | null;
  onchainIssuerId: string;
  approvedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminInstitution extends Institution {
  _count: { users: number; certificates: number };
}

export interface Me {
  user: User;
  institution: Institution | null;
}

export type InvitationStatus = 'PENDING' | 'ACCEPTED' | 'REVOKED' | 'EXPIRED';

export interface Invitation {
  id: string;
  email: string;
  role: InstitutionRole;
  status: InvitationStatus;
  expiresAt: string;
  acceptedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
  invitedBy: { id: string; name: string };
}

export interface PublicInvitation {
  email: string;
  role: InstitutionRole;
  expiresAt: string;
  institution: { name: string };
}

export interface AuditLog {
  id: string;
  action: string;
  entityType: string | null;
  entityId: string | null;
  metadata: Record<string, unknown> | null;
  ipAddress: string | null;
  createdAt: string;
  institutionId: string | null;
  actor: { id: string; name: string; email: string } | null;
}

export interface Recipient {
  id: string;
  fullName: string;
  email: string;
  externalRef: string | null;
  createdAt: string;
  updatedAt: string;
  _count?: { certificates: number };
}

export interface Template {
  id: string;
  institutionId: string | null;
  name: string;
  layout: TemplateLayout;
  config: TemplateConfig;
  isDefault: boolean;
  isSystem: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Certificate {
  id: string;
  code: string;
  status: CertificateStatus;
  expired: boolean;
  expiringSoon: boolean;
  recipientName: string;
  title: string;
  description: string | null;
  grade: string | null;
  issueDate: string;
  expiryDate: string | null;
  recipient: { id: string; fullName: string; email: string; externalRef: string | null };
  template: { id: string; name: string; layout: TemplateLayout };
  batchId: string | null;
  issuedBy: { id: string; name: string };
  verifyUrl: string;
  pdfReady: boolean;
  blockchain: {
    certIdHash: string;
    dataHash: string | null;
    fileHash: string | null;
    chainId: number | null;
    contractAddress: string | null;
    txHash: string | null;
    blockNumber: string | null;
    anchoredAt: string | null;
    explorerUrl: string | null;
  };
  revocation: {
    revokedAt: string;
    reason: string | null;
    revokedBy: { id: string; name: string } | null;
    txHash: string | null;
    confirmedAt: string | null;
    explorerUrl: string | null;
  } | null;
  replaces: { id: string; code: string } | null;
  replacedBy: { id: string; code: string } | null;
  createdAt: string;
  updatedAt: string;
}

export interface CertificateDetail extends Certificate {
  anchoring: {
    type: 'ISSUE' | 'ISSUE_BATCH' | 'REVOKE';
    status: 'QUEUED' | 'SUBMITTED' | 'CONFIRMED' | 'FAILED';
    attempts: number;
    maxAttempts: number;
    lastError: string | null;
    runAfter: string;
    updatedAt: string;
  } | null;
}

export type BatchStatus = 'VALIDATED' | 'PROCESSING' | 'COMPLETED' | 'PARTIAL' | 'FAILED';

export interface Batch {
  id: string;
  fileName: string;
  status: BatchStatus;
  totalRows: number;
  validRows: number;
  invalidCount: number;
  successCount: number;
  failedCount: number;
  confirmBy: string | null;
  createdAt: string;
  updatedAt: string;
  template: { id: string; name: string; layout: TemplateLayout };
  createdBy: { id: string; name: string };
}

export interface RowError {
  row: number;
  field?: string;
  message: string;
}

export interface BatchDetail extends Batch {
  errors: RowError[];
  certificates: Record<CertificateStatus, number>;
}

export interface StagedRow {
  row: number;
  recipientName: string;
  email: string;
  title: string;
  description: string | null;
  grade: string | null;
  issueDate: string;
  expiryDate: string | null;
  externalRef: string | null;
}

export interface BatchValidation {
  batch: Batch;
  errors: RowError[];
  warnings: string[];
  duplicateOfBatchId: string | null;
  preview: StagedRow[];
}
