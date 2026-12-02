import { cn } from '@/lib/utils';
import type {
  BatchStatus,
  CertificateStatus,
  InstitutionStatus,
  InvitationStatus,
  WalletPermissionStatus,
} from '@/lib/types';

type Tone = 'neutral' | 'teal' | 'amber' | 'red' | 'navy';

const TONES: Record<Tone, string> = {
  neutral: 'bg-muted text-muted-foreground ring-border',
  teal: 'bg-teal-soft text-teal-ink ring-teal-ink/25',
  amber: 'bg-amber-soft text-amber-ink ring-amber-ink/25',
  red: 'bg-red-soft text-red-ink ring-red-ink/25',
  navy: 'bg-accent text-primary-strong ring-primary/25',
};

export function Pill({
  tone = 'neutral',
  children,
  dot = true,
  className,
}: {
  tone?: Tone;
  children: React.ReactNode;
  dot?: boolean;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap ring-1 ring-inset',
        TONES[tone],
        className,
      )}
    >
      {dot && <span className="size-1.5 rounded-full bg-current opacity-80" aria-hidden />}
      {children}
    </span>
  );
}

const CERT: Record<CertificateStatus, [Tone, string]> = {
  PENDING: ['amber', 'Anchoring'],
  ISSUED: ['teal', 'Issued'],
  FAILED: ['red', 'Anchoring failed'],
  REVOKED: ['neutral', 'Revoked'],
};

export function CertificateStatusBadge({
  status,
  expired,
}: {
  status: CertificateStatus;
  expired?: boolean;
}) {
  if (expired && status !== 'REVOKED') return <Pill tone="neutral">Expired</Pill>;
  const [tone, label] = CERT[status];
  return <Pill tone={tone}>{label}</Pill>;
}

const INST: Record<InstitutionStatus, [Tone, string]> = {
  PENDING: ['amber', 'Pending approval'],
  APPROVED: ['teal', 'Approved'],
  SUSPENDED: ['red', 'Suspended'],
  REJECTED: ['neutral', 'Rejected'],
};

export function InstitutionStatusBadge({ status }: { status: InstitutionStatus }) {
  const [tone, label] = INST[status];
  return <Pill tone={tone}>{label}</Pill>;
}

const BATCH: Record<BatchStatus, [Tone, string]> = {
  VALIDATED: ['navy', 'Awaiting confirmation'],
  PROCESSING: ['amber', 'Processing'],
  COMPLETED: ['teal', 'Completed'],
  PARTIAL: ['red', 'Partially failed'],
  FAILED: ['red', 'Failed'],
};

export function BatchStatusBadge({ status }: { status: BatchStatus }) {
  const [tone, label] = BATCH[status];
  return <Pill tone={tone}>{label}</Pill>;
}

const INVITE: Record<InvitationStatus, Tone> = {
  PENDING: 'amber',
  ACCEPTED: 'teal',
  REVOKED: 'neutral',
  EXPIRED: 'neutral',
};

export function InvitationStatusBadge({ status }: { status: InvitationStatus }) {
  return <Pill tone={INVITE[status]}>{status.charAt(0) + status.slice(1).toLowerCase()}</Pill>;
}

const WALLET_PERMISSION: Record<WalletPermissionStatus, [Tone, string]> = {
  PENDING_GRANT: ['amber', 'Awaiting platform approval'],
  ACTIVE: ['teal', 'Authorised on-chain'],
  PENDING_REVOKE: ['amber', 'Removal pending'],
  REVOKED: ['neutral', 'Removed'],
};

export function WalletPermissionBadge({ status }: { status: WalletPermissionStatus }) {
  const [tone, label] = WALLET_PERMISSION[status];
  return <Pill tone={tone}>{label}</Pill>;
}
