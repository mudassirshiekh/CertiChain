import { testNetworkName } from '@certichain/shared';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Ban,
  CheckCircle2,
  Download,
  ExternalLink,
  Loader2,
  MoreHorizontal,
  RefreshCw,
  RotateCw,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { LifecycleTimeline } from '@/features/proof/LifecycleTimeline';
import { SharePanel } from '@/features/share/SharePanel';
import { ProofExplorer } from '@/features/proof/ProofExplorer';
import { WalletSigningPanel } from '@/features/anchoring/WalletSigningPanel';
import { Link, useParams } from 'react-router';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { CopyButton, HashValue } from '@/components/controls';
import { DetailItem, ErrorState, PageHeader, Panel } from '@/components/page';
import { CertificateStatusBadge } from '@/components/status';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuth } from '@/features/auth/auth';
import { errorMessage } from '@/lib/api';
import { downloadFile } from '@/lib/download';
import { formatDate, formatDateTime, formatRelative } from '@/lib/format';
import type { CertificateDetail } from '@/lib/types';
import { cn } from '@/lib/utils';
import { useCertificate, useRetryAnchoring, useRevokeCertificate } from './api';
import { ReissueDialog } from './ReissueDialog';

function Callout({
  tone,
  icon,
  title,
  children,
  action,
}: {
  tone: 'teal' | 'amber' | 'red' | 'neutral';
  icon: ReactNode;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  const tones = {
    teal: 'border-teal-ink/25 bg-teal-soft',
    amber: 'border-amber-ink/25 bg-amber-soft',
    red: 'border-destructive/20 bg-red-soft',
    neutral: 'border-border bg-muted/60',
  };
  return (
    <div
      className={cn(
        'flex flex-col gap-3 rounded-xl border px-4 py-3.5 sm:flex-row sm:items-start sm:justify-between',
        tones[tone],
      )}
    >
      <div className="flex gap-3">
        <span className="mt-0.5 shrink-0">{icon}</span>
        <div className="text-sm">
          <p className="font-medium text-foreground">{title}</p>
          {children && <div className="mt-0.5 text-muted-foreground">{children}</div>}
        </div>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

function AnchoringStatus({
  c,
  canRetry,
  onRetry,
  retrying,
}: {
  c: CertificateDetail;
  canRetry: boolean;
  onRetry: () => void;
  retrying: boolean;
}) {
  const job = c.anchoring;
  const retryButton = canRetry ? (
    <Button size="sm" variant="outline" onClick={onRetry} disabled={retrying}>
      <RotateCw /> {retrying ? 'Retrying…' : 'Retry'}
    </Button>
  ) : null;

  if (c.status === 'ISSUED') {
    return (
      <Callout
        tone="teal"
        icon={<CheckCircle2 className="size-4 text-teal" />}
        title="Anchored on the blockchain"
      >
        Fingerprints recorded {formatDateTime(c.blockchain.anchoredAt)}
        {c.blockchain.explorerUrl && (
          <>
            {' · '}
            <a
              href={c.blockchain.explorerUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-foreground underline-offset-4 hover:underline"
            >
              View transaction <ExternalLink className="size-3" />
            </a>
          </>
        )}
      </Callout>
    );
  }
  if (c.status === 'PENDING') {
    // Wallet-signing institutions: the signing panel below explains and drives this step
    if (job?.signingMode === 'WALLET') return null;
    const waiting = job && job.status === 'QUEUED' && job.attempts > 0;
    return (
      <Callout
        tone="amber"
        icon={<Loader2 className="size-4 animate-spin text-amber" />}
        title={c.pdfReady ? 'Anchoring on the blockchain' : 'Generating the PDF'}
      >
        {waiting ? (
          <>
            Attempt {job.attempts} of {job.maxAttempts} did not complete
            {job.lastError ? ` (${job.lastError})` : ''}. Next attempt{' '}
            {formatRelative(job.runAfter)}.
          </>
        ) : (
          'This page updates automatically. Certificates are shown as issued only after the transaction is confirmed.'
        )}
      </Callout>
    );
  }
  if (c.status === 'FAILED') {
    return (
      <Callout
        tone="red"
        icon={<AlertTriangle className="size-4 text-destructive" />}
        title="Anchoring failed"
        action={retryButton}
      >
        {job?.lastError ?? 'The certificate could not be written to the blockchain.'}
        {!canRetry && ' Ask an administrator to retry.'}
      </Callout>
    );
  }
  return null;
}

function RevocationStatus({
  c,
  canRetry,
  onRetry,
  retrying,
}: {
  c: CertificateDetail;
  canRetry: boolean;
  onRetry: () => void;
  retrying: boolean;
}) {
  const r = c.revocation;
  if (!r) return null;
  const onchainFailed =
    !r.confirmedAt && c.anchoring?.type === 'REVOKE' && c.anchoring.status === 'FAILED';
  return (
    <Callout
      tone="neutral"
      icon={<Ban className="size-4 text-muted-foreground" />}
      title={`${r.confirmedAt || !c.blockchain.txHash ? 'Revoked' : 'Revocation requested'} ${formatDateTime(r.revokedAt)}${r.revokedBy ? ` by ${r.revokedBy.name}` : ''}`}
      action={
        onchainFailed && canRetry ? (
          <Button size="sm" variant="outline" onClick={onRetry} disabled={retrying}>
            <RotateCw /> Retry on-chain revocation
          </Button>
        ) : null
      }
    >
      {r.reason && <p>Reason: {r.reason}</p>}
      <p className="mt-1">
        {r.confirmedAt ? (
          <>
            Revocation confirmed on-chain {formatDateTime(r.confirmedAt)}
            {r.blockNumber && <> · Block {r.blockNumber}</>}
            {r.explorerUrl && (
              <>
                {' · '}
                <a
                  href={r.explorerUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="text-foreground underline-offset-4 hover:underline"
                >
                  View transaction
                </a>
              </>
            )}
          </>
        ) : !c.blockchain.txHash ? (
          'It was never anchored, so nothing needs to change on-chain.'
        ) : onchainFailed ? (
          `Writing the revocation on-chain failed${c.anchoring?.lastError ? ` (${c.anchoring.lastError})` : ''}.`
        ) : (
          'Pending: the blockchain still shows this certificate as valid until the revocation transaction is confirmed.'
        )}
      </p>
    </Callout>
  );
}

export function CertificateDetailPage() {
  const { id = '' } = useParams();
  const { isAdmin, isApproved, institution } = useAuth();
  const query = useCertificate(id);
  const revoke = useRevokeCertificate(id);
  const retry = useRetryAnchoring(id);
  const [revokeOpen, setRevokeOpen] = useState(false);
  const [reissueOpen, setReissueOpen] = useState(false);
  const [downloading, setDownloading] = useState(false);

  if (query.isLoading) {
    return (
      <div className="grid gap-6" aria-busy="true">
        <Skeleton className="h-10 w-1/2" />
        <Skeleton className="h-16" />
        <Skeleton className="h-64" />
      </div>
    );
  }
  if (query.isError || !query.data) {
    return (
      <ErrorState
        error={query.error}
        onRetry={() => query.refetch()}
        title="Could not load this certificate"
      />
    );
  }

  const c = query.data;
  const canManage = isAdmin && isApproved;
  const canRetryIssue = canManage && c.status === 'FAILED';
  const canRetryRevoke =
    canManage &&
    c.status === 'REVOKED' &&
    !c.revocation?.confirmedAt &&
    c.anchoring?.type === 'REVOKE' &&
    c.anchoring.status === 'FAILED';

  async function download() {
    setDownloading(true);
    try {
      await downloadFile(`/api/certificates/${c.id}/pdf`, `${c.code}.pdf`);
    } catch (err) {
      toast.error(errorMessage(err, 'Could not download the PDF'));
    } finally {
      setDownloading(false);
    }
  }

  function runRetry() {
    retry.mutate(undefined, {
      onSuccess: () => toast.success('Queued for another attempt'),
      onError: (err) => toast.error(errorMessage(err)),
    });
  }

  return (
    <>
      <PageHeader
        eyebrow={
          <Link to="/certificates" className="inline-flex items-center gap-1 hover:text-foreground">
            <ArrowLeft className="size-3.5" /> Certificates
          </Link>
        }
        title={
          <span className="flex flex-wrap items-center gap-3">
            {c.recipientName}
            <CertificateStatusBadge status={c.status} expired={c.expired} />
          </span>
        }
        description={c.title}
        actions={
          <>
            <Button variant="outline" onClick={download} disabled={!c.pdfReady || downloading}>
              <Download />{' '}
              {downloading ? 'Downloading…' : c.pdfReady ? 'Download PDF' : 'PDF in progress'}
            </Button>
            {canManage && (c.status !== 'REVOKED' || !c.replacedBy) ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="icon" aria-label="More actions">
                    <MoreHorizontal />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {!c.replacedBy && (
                    <DropdownMenuItem onSelect={() => setReissueOpen(true)}>
                      <RefreshCw /> Reissue with corrections
                    </DropdownMenuItem>
                  )}
                  {c.status !== 'REVOKED' && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem variant="destructive" onSelect={() => setRevokeOpen(true)}>
                        <Ban /> Revoke certificate
                      </DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
          </>
        }
      />

      <div className="grid gap-3">
        <AnchoringStatus
          c={c}
          canRetry={canRetryIssue}
          onRetry={runRetry}
          retrying={retry.isPending}
        />
        <RevocationStatus
          c={c}
          canRetry={canRetryRevoke}
          onRetry={runRetry}
          retrying={retry.isPending}
        />
        <WalletSigningPanel certificate={c} />
        {c.replacedBy && (
          <Callout
            tone="neutral"
            icon={<ArrowRight className="size-4 text-muted-foreground" />}
            title="Replaced by a corrected certificate"
          >
            <Link
              to={`/certificates/${c.replacedBy.id}`}
              className="font-mono text-foreground underline-offset-4 hover:underline"
            >
              {c.replacedBy.code}
            </Link>
          </Callout>
        )}
        {c.replaces && (
          <Callout
            tone="neutral"
            icon={<RefreshCw className="size-4 text-muted-foreground" />}
            title="Reissue of an earlier certificate"
          >
            Replaces{' '}
            <Link
              to={`/certificates/${c.replaces.id}`}
              className="font-mono text-foreground underline-offset-4 hover:underline"
            >
              {c.replaces.code}
            </Link>
          </Callout>
        )}
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <Panel title="Certificate">
          <dl className="grid grid-cols-1 gap-x-6 gap-y-5 sm:grid-cols-2">
            <DetailItem label="Certificate ID">
              <span className="inline-flex items-center gap-1 font-mono text-[13px]">
                {c.code}
                <CopyButton value={c.code} label="Copy certificate ID" />
              </span>
            </DetailItem>
            <DetailItem label="Template">{c.template.name}</DetailItem>
            <DetailItem label="Recipient">
              {c.recipient.fullName}
              <span className="block text-xs text-muted-foreground">{c.recipient.email}</span>
              {c.recipient.externalRef && (
                <span className="block text-xs text-muted-foreground">
                  Ref. {c.recipient.externalRef}
                </span>
              )}
            </DetailItem>
            <DetailItem label="Grade">{c.grade ?? '—'}</DetailItem>
            <DetailItem label="Title" className="sm:col-span-2">
              {c.title}
            </DetailItem>
            {c.description && (
              <DetailItem label="Description" className="sm:col-span-2">
                {c.description}
              </DetailItem>
            )}
            <DetailItem label="Issue date">{formatDate(c.issueDate)}</DetailItem>
            <DetailItem label="Expiry">
              {c.expiryDate ? (
                <>
                  {formatDate(c.expiryDate)}
                  {c.expired && <span className="ml-2 text-xs text-destructive">Expired</span>}
                  {c.expiringSoon && (
                    <span className="ml-2 text-xs text-amber-ink">Expires soon</span>
                  )}
                </>
              ) : (
                'Does not expire'
              )}
            </DetailItem>
            <DetailItem label="Issued by">{c.issuedBy.name}</DetailItem>
            <DetailItem label="Created">{formatDateTime(c.createdAt)}</DetailItem>
            {c.batchId && (
              <DetailItem label="Bulk batch">
                <Link to={`/batches/${c.batchId}`} className="underline-offset-4 hover:underline">
                  View batch
                </Link>
              </DetailItem>
            )}
          </dl>
        </Panel>

        <div className="grid min-w-0 grid-cols-1 content-start gap-6">
          <Panel
            title="Public verification"
            description="Anyone can check this certificate at this link (also in the PDF’s QR code)."
          >
            <div className="flex items-center gap-1 rounded-lg border bg-muted/40 py-1 pr-1 pl-3">
              <code className="min-w-0 flex-1 truncate font-mono text-xs">{c.verifyUrl}</code>
              <CopyButton value={c.verifyUrl} label="Copy verification link" />
            </div>
          </Panel>
          <Panel
            title="Blockchain proof"
            description="Only these fingerprints are public. No personal data is stored on-chain."
          >
            <dl className="grid grid-cols-1 gap-4">
              <DetailItem label="Certificate ID hash">
                <HashValue value={c.blockchain.certIdHash} label="certificate ID hash" />
              </DetailItem>
              <DetailItem label="Data fingerprint (SHA-256)">
                <HashValue value={c.blockchain.dataHash} label="data fingerprint" />
              </DetailItem>
              <DetailItem label="PDF fingerprint (SHA-256)">
                <HashValue value={c.blockchain.fileHash} label="PDF fingerprint" />
              </DetailItem>
              <DetailItem label="Transaction">
                {c.blockchain.txHash ? (
                  <span className="flex flex-wrap items-center gap-x-2">
                    <HashValue value={c.blockchain.txHash} label="transaction hash" />
                    {c.blockchain.blockNumber && (
                      <span className="text-xs text-muted-foreground">
                        Block {c.blockchain.blockNumber}
                      </span>
                    )}
                  </span>
                ) : (
                  <span className="text-muted-foreground">Not anchored yet</span>
                )}
              </DetailItem>
              {c.blockchain.contractAddress && (
                <DetailItem label="Registry contract">
                  <HashValue value={c.blockchain.contractAddress} label="contract address" />
                </DetailItem>
              )}
            </dl>
          </Panel>
        </div>
      </div>

      {c.status !== 'FAILED' && (
        <div className="mt-6">
          <SharePanel
            voice="institution"
            cert={{
              code: c.code,
              title: c.title,
              institutionName: institution?.name ?? '',
              issueDate: c.issueDate,
              expiryDate: c.expiryDate,
              state:
                c.status === 'REVOKED'
                  ? 'revoked'
                  : c.status !== 'ISSUED'
                    ? 'pending'
                    : c.expired
                      ? 'expired'
                      : 'active',
              // Unknown standing never unlocks promotion
              demo: institution?.isDemo === true,
              institutionVerified:
                institution?.isDemo === false &&
                institution.status === 'APPROVED' &&
                institution.onchainSuspended === false,
              testNetwork: testNetworkName(c.blockchain.chainId),
              verifyUrl: c.verifyUrl,
              recipientName: c.recipientName,
              grade: c.grade,
            }}
          />
        </div>
      )}

      <Panel
        className="mt-6"
        title="Lifecycle timeline"
        description="Every recorded step, oldest first. On-chain steps are checked against the blockchain."
      >
        <LifecycleTimeline source={{ kind: 'institution', id: c.id }} />
      </Panel>

      {c.blockchain.txHash && (
        <Panel
          className="mt-6"
          title="Blockchain Proof Explorer"
          description="Evidence read live from the registry: transactions, events, signer and fees."
        >
          <ProofExplorer source={{ kind: 'institution', id: c.id }} />
        </Panel>
      )}

      <ConfirmDialog
        open={revokeOpen}
        onOpenChange={setRevokeOpen}
        title={`Revoke ${c.code}?`}
        description="The certificate is marked revoked in CertiChain straight away. Public verification reads the blockchain, so it shows as revoked only once the revocation transaction is confirmed on-chain (with wallet signing, after you approve it in MetaMask). This cannot be undone."
        confirmLabel="Revoke certificate"
        destructive
        pending={revoke.isPending}
        reason={{
          label: 'Reason',
          placeholder: 'e.g. Issued in error',
          minLength: 5,
          maxLength: 500,
        }}
        onConfirm={(reason) =>
          revoke.mutate(reason, {
            onSuccess: () => {
              toast.success('Certificate revoked');
              setRevokeOpen(false);
            },
            onError: (err) => toast.error(errorMessage(err)),
          })
        }
      />
      {canManage && (
        <ReissueDialog certificate={c} open={reissueOpen} onOpenChange={setReissueOpen} />
      )}
    </>
  );
}
