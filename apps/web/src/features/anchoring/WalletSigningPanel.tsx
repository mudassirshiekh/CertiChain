import { shortAddress } from '@certichain/shared';
import { useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, ExternalLink, KeyRound, Loader2, TriangleAlert } from 'lucide-react';
import { useEffect } from 'react';
import { CopyButton } from '@/components/controls';
import { Button } from '@/components/ui/button';
import { certificateKeys } from '@/features/certificates/api';
import { useAuth } from '@/features/auth/auth';
import { formatDateTime } from '@/lib/format';
import type { CertificateDetail } from '@/lib/types';
import { WalletTechnicalDetails } from '@/features/wallet/WalletErrorNotice';
import { anchoringKeys, recheckSigning } from './api';
import { PHASE_TEXT, useSignJob, type SignPhase } from './useSignJob';

/**
 * Wallet-signing institutions: the certificate (or revocation) is only recorded on-chain when an
 * authorised team wallet approves a transaction in MetaMask. The server prepares the call from its
 * own records and re-verifies the transaction on the chain before anything is marked as done. It
 * never signs for the institution and never falls back to server signing.
 */
export function WalletSigningPanel({ certificate: c }: { certificate: CertificateDetail }) {
  const job = c.anchoring;
  const { isAdmin } = useAuth();
  const qc = useQueryClient();
  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: certificateKeys.detail(c.id) }),
      qc.invalidateQueries({ queryKey: anchoringKeys.open }),
    ]);
  const signer = useSignJob(refresh);
  const { phase, error } = signer;
  const sentHash = signer.sentHash?.jobId === job?.id ? signer.sentHash : null;

  // A transaction that is already being confirmed (e.g. after a page reload): keep checking
  const confirming = job?.signingMode === 'WALLET' && job.status === 'SUBMITTED';
  useEffect(() => {
    if (!confirming || !job) return;
    let alive = true;
    const timer = setInterval(() => {
      void recheckSigning(job.id)
        .then(() => {
          if (alive) void refresh();
        })
        .catch(() => undefined);
    }, 3000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [confirming, job?.id]);

  if (!job || job.signingMode !== 'WALLET') return null;

  if (job.status === 'CONFIRMED' && job.txHash) {
    return (
      <Summary
        title={job.type === 'REVOKE' ? 'Revoked by your wallet' : 'Signed by your wallet'}
        signer={job.signerAddress}
        txHash={job.txHash}
        block={job.type === 'REVOKE' ? c.revocation?.blockNumber : c.blockchain.blockNumber}
        when={job.type === 'REVOKE' ? c.revocation?.confirmedAt : c.blockchain.anchoredAt}
        explorerUrl={
          job.type === 'REVOKE'
            ? (c.revocation?.explorerUrl ?? c.blockchain.explorerUrl)
            : c.blockchain.explorerUrl
        }
      />
    );
  }
  if (job.status !== 'AWAITING_SIGNATURE' && job.status !== 'SUBMITTED') return null;

  const revoke = job.type === 'REVOKE';
  const busy = phase !== 'idle';
  const mayRevoke = !revoke || isAdmin;

  return (
    <section
      aria-label="Wallet signature required"
      className="grid gap-3 rounded-xl border border-amber-ink/25 bg-amber-soft p-4 text-sm"
    >
      <div className="flex items-start gap-2.5">
        <KeyRound className="mt-0.5 size-4 shrink-0 text-amber" aria-hidden />
        <div className="grid gap-1">
          <h2 className="font-medium text-foreground">
            {revoke
              ? 'Revocation needs your wallet signature'
              : 'This certificate needs your wallet signature'}
          </h2>
          <p className="text-muted-foreground">
            Your institution uses wallet signing: the record is only written to the blockchain when
            an authorised team wallet approves it in MetaMask. CertiChain’s server will not sign for
            you. You pay the network fee from your wallet.
          </p>
        </div>
      </div>

      {confirming && job.txHash && (
        <p role="status" className="flex flex-wrap items-center gap-2">
          <Loader2 className="size-4 animate-spin" aria-hidden />
          Waiting for the blockchain to confirm transaction{' '}
          <span className="font-mono text-xs">{shortAddress(job.txHash)}</span>
          <CopyButton value={job.txHash} label="Copy transaction hash" />
          {job.explorerUrl && (
            <a
              href={job.explorerUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 underline-offset-4 hover:underline"
            >
              Explorer <ExternalLink className="size-3" aria-hidden />
            </a>
          )}
        </p>
      )}

      {!confirming && job.lastError && !error && (
        <p role="alert" className="flex items-start gap-2 text-destructive">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          {job.lastError}
        </p>
      )}
      {error && (
        <p role="alert" className="flex items-start gap-2 text-destructive">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          {error}
        </p>
      )}
      {error && <WalletTechnicalDetails details={signer.errorDetails} />}
      {!mayRevoke && (
        <p className="text-muted-foreground">An institution admin must sign this revocation.</p>
      )}

      {!confirming && (
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={() => void signer.sign(job.id)} disabled={busy || !mayRevoke}>
            {busy ? (
              <>
                <Loader2 className="animate-spin" aria-hidden />{' '}
                {PHASE_TEXT[phase as Exclude<SignPhase, 'idle'>]}
              </>
            ) : error || job.lastError ? (
              'Sign again in MetaMask'
            ) : revoke ? (
              'Revoke in MetaMask'
            ) : (
              'Sign in MetaMask'
            )}
          </Button>
          {sentHash && !busy && (
            <Button variant="outline" onClick={() => void signer.retryReport()}>
              Check my sent transaction
            </Button>
          )}
        </div>
      )}
    </section>
  );
}

function Summary({
  title,
  signer,
  txHash,
  block,
  when,
  explorerUrl,
}: {
  title: string;
  signer: string | null;
  txHash: string;
  block: string | number | null | undefined;
  when: string | null | undefined;
  explorerUrl: string | null | undefined;
}) {
  return (
    <section
      aria-label="Wallet transaction"
      className="grid gap-2 rounded-xl border border-teal-ink/25 bg-teal-soft p-4 text-sm"
    >
      <h2 className="flex items-center gap-2 font-medium text-foreground">
        <CheckCircle2 className="size-4 text-teal" aria-hidden /> {title}
      </h2>
      <dl className="grid gap-1.5 sm:grid-cols-[8rem_1fr]">
        {signer && (
          <>
            <dt className="text-muted-foreground">Wallet</dt>
            <dd className="flex items-center gap-1.5 font-mono text-xs" title={signer}>
              {signer}
              <CopyButton value={signer} label="Copy wallet address" />
            </dd>
          </>
        )}
        <dt className="text-muted-foreground">Transaction</dt>
        <dd className="flex min-w-0 items-center gap-1.5 font-mono text-xs">
          <span className="truncate" title={txHash}>
            {txHash}
          </span>
          <CopyButton value={txHash} label="Copy transaction hash" />
        </dd>
        {block !== null && block !== undefined && (
          <>
            <dt className="text-muted-foreground">Block</dt>
            <dd className="font-mono text-xs">{String(block)}</dd>
          </>
        )}
        {when && (
          <>
            <dt className="text-muted-foreground">Confirmed</dt>
            <dd>{formatDateTime(when)}</dd>
          </>
        )}
      </dl>
      {explorerUrl && (
        <a
          href={explorerUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex w-fit items-center gap-1 text-foreground underline-offset-4 hover:underline"
        >
          View on the block explorer <ExternalLink className="size-3" aria-hidden />
        </a>
      )}
    </section>
  );
}
