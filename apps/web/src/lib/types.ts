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
  /** false until the owner confirmed the mailbox; absent on lists that do not carry it */
  emailVerified?: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

export interface Institution {
  id: string;
  name: string;
  slug: string;
  contactEmail: string;
  website: string | null;
  description: string | null;
  logoMimeType: string | null;
  publicProfileEnabled: boolean;
  publicProfileEnabledAt: string | null;
  status: InstitutionStatus;
  statusReason: string | null;
  onchainIssuerId: string;
  /** Sandbox institution created in Demo Mode: unverified test data */
  isDemo: boolean;
  /** The registry suspension mirrored by CertiChain */
  onchainSuspended: boolean;
  approvedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminInstitution extends Institution {
  _count: { users: number; certificates: number };
  /** The active administrator reviewed at approval (one with a verified email, if any) */
  administrator: { name: string; email: string; emailVerified: boolean } | null;
}

export interface Me {
  user: User;
  institution: Institution | null;
  /** How this account can sign in. */
  authMethods: { password: boolean; wallets: number };
}

export interface LinkedWallet {
  id: string;
  address: string;
  createdAt: string;
  lastUsedAt: string | null;
  /** This browser session was signed in with this wallet. */
  currentSession: boolean;
}

export interface WalletList {
  wallets: LinkedWallet[];
  hasPassword: boolean;
  maxWallets: number;
  recentAuthUntil: string;
}

export interface WalletConfig {
  chainIds: number[];
  defaultChainId: number;
  challengeTtlSeconds: number;
  recentAuthMinutes: number;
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
  /** CUSTOM layout only */
  design: unknown;
  version: number;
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
    blockNumber: string | null;
    explorerUrl: string | null;
  } | null;
  replaces: { id: string; code: string } | null;
  replacedBy: { id: string; code: string } | null;
  createdAt: string;
  updatedAt: string;
}

export interface CertificateDetail extends Certificate {
  anchoring: {
    id: string;
    signingMode: 'CUSTODIAL' | 'WALLET';
    signerAddress: string | null;
    txHash: string | null;
    explorerUrl: string | null;
    type: 'ISSUE' | 'ISSUE_BATCH' | 'REVOKE';
    status: 'QUEUED' | 'AWAITING_SIGNATURE' | 'SUBMITTED' | 'CONFIRMED' | 'FAILED';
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

export interface BatchSigningChunk {
  id: string;
  status: SigningJob['status'];
  certificates: number;
  txHash: string | null;
  signerAddress: string | null;
  explorerUrl: string | null;
  lastError: string | null;
}

/** Wallet-signed batches: one signature per chunk of certificates. */
export interface BatchSigning {
  chunks: BatchSigningChunk[];
  total: number;
  awaiting: number;
  submitted: number;
  confirmed: number;
  /** Certificates whose documents are still being generated */
  preparing: number;
}

export interface BatchDetail extends Batch {
  errors: RowError[];
  certificates: Record<CertificateStatus, number>;
  signing: BatchSigning | null;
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

export type SigningMode = 'CUSTODIAL' | 'WALLET';
export type WalletPermissionStatus = 'PENDING_GRANT' | 'ACTIVE' | 'PENDING_REVOKE' | 'REVOKED';

export interface WalletPermissionUser {
  id: string;
  name: string;
  email: string;
  role: Role;
}

export interface WalletPermission {
  id: string;
  institutionId: string;
  /** Chain of the institution's own registry (platform view only) */
  chainId?: number;
  address: string;
  permissions: ('ISSUE' | 'REVOKE')[];
  status: WalletPermissionStatus;
  txHash: string | null;
  confirmedAt: string | null;
  createdAt: string;
  user: WalletPermissionUser | null;
}

export interface InstitutionWalletState {
  signingMode: SigningMode;
  walletSigningAvailable: boolean;
  institutionStatus: InstitutionStatus;
  onchainSuspended: boolean;
  activeIssuerWallets: number;
  awaitingSignatures: number;
  permissions: WalletPermission[];
  eligibleWallets: {
    id: string;
    address: string;
    permissions: ('ISSUE' | 'REVOKE')[];
    user: WalletPermissionUser;
  }[];
}

export interface AdminWalletPermission extends WalletPermission {
  institution: { id: string; name: string; status: InstitutionStatus } | null;
  rotationCandidates: { id: string; address: string; userName: string }[];
}

export interface AdminWalletPermissions {
  items: AdminWalletPermission[];
  suspensionTasks: {
    institutionId: string;
    institutionName: string;
    institutionStatus: InstitutionStatus;
    action: 'SUSPEND' | 'REINSTATE';
  }[];
  chain: { chainId: number; registryAddress: string } | null;
  registries?: { target: 'PRODUCTION' | 'SANDBOX'; chainId: number; registryAddress: string }[];
}

export interface PreparedTransaction {
  chainId: number;
  to: string;
  data: string;
  summary: string;
}

export interface SigningJob {
  id: string;
  type: 'ISSUE' | 'ISSUE_BATCH' | 'REVOKE';
  status: 'QUEUED' | 'AWAITING_SIGNATURE' | 'SUBMITTED' | 'CONFIRMED' | 'FAILED';
  signingMode: 'CUSTODIAL' | 'WALLET';
  txHash: string | null;
  signerAddress: string | null;
  lastError: string | null;
  createdAt: string;
  submittedAt: string | null;
  chainId: number;
  explorerUrl: string | null;
  certificate: {
    id: string;
    code: string;
    title: string;
    recipientName: string;
    status: string;
    blockNumber: number | null;
    anchoredAt: string | null;
  } | null;
}
