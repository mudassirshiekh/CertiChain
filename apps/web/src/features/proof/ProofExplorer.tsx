import type { BlockchainProof, ProofStatus, TransactionProof } from '@certichain/shared';
import { ExternalLink, RotateCw } from 'lucide-react';
import type { ReactNode } from 'react';
import { HashValue } from '@/components/controls';
import { DetailItem, ErrorState } from '@/components/page';
import { Pill } from '@/components/status';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useProof, type ProofSource } from './api';
import { formatDateTime } from '@/lib/format';
import { TestNetworkNotice } from '@/features/verify/TestNetworkNotice';

/**
 * Blockchain Proof Explorer. The server re-reads the evidence from the record's own registry and
 * says what it found; this view never upgrades anything to "verified" on its own.
 */
const STATUS: Record<ProofStatus, { label: string; tone: 'teal' | 'amber' | 'red' | 'neutral' }> = {
  CONFIRMED: { label: 'Confirmed and verified', tone: 'teal' },
  PENDING: { label: 'Pending', tone: 'amber' },
  UNAVAILABLE: { label: 'Could not be checked', tone: 'neutral' },
  FAILED: { label: 'Transaction failed', tone: 'red' },
  MISMATCH: { label: 'Does not match', tone: 'red' },
  NOT_RECORDED: { label: 'Not on the blockchain', tone: 'neutral' },
};

const REGISTRY_TYPE = {
  PRODUCTION: 'Production registry',
  SANDBOX: 'Sandbox registry (demo)',
  UNKNOWN: 'Unrecognised registry',
} as const;

const METHOD = {
  WALLET: 'Institution wallet (MetaMask)',
  CUSTODIAL: 'CertiChain relayer (server-signed)',
};

const gwei = (wei: string) =>
  `${(Number(wei) / 1e9).toLocaleString('en-GB', { maximumFractionDigits: 6 })} gwei`;

function Explorer({ href, children }: { href: string | null; children: ReactNode }) {
  if (!href) return null;
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer noopener"
      className="inline-flex items-center gap-1 text-xs text-foreground underline-offset-4 hover:underline"
    >
      {children} <ExternalLink className="size-3" aria-hidden />
    </a>
  );
}

function TransactionCard({
  title,
  tx,
  chainId,
}: {
  title: string;
  tx: TransactionProof;
  chainId: number | null;
}) {
  const s = STATUS[tx.status];
  const scan = chainId === 97 || chainId === 56 ? 'BscScan' : 'the block explorer';
  return (
    <section aria-label={title} className="rounded-lg border bg-card p-4">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        <Pill tone={s.tone}>{s.label}</Pill>
      </header>
      <p className="mt-2 text-sm text-muted-foreground">{tx.note}</p>
      {tx.txHash && (
        <dl className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <DetailItem label="Transaction hash" className="sm:col-span-2">
            <span className="flex max-w-full min-w-0 flex-wrap items-center gap-x-3">
              <HashValue value={tx.txHash} label="transaction hash" />
              <Explorer href={tx.explorerUrl}>View on {scan}</Explorer>
            </span>
          </DetailItem>
          {tx.blockNumber && <DetailItem label="Block">{tx.blockNumber}</DetailItem>}
          {tx.blockTimestamp && (
            <DetailItem label="Block time">{formatDateTime(tx.blockTimestamp)}</DetailItem>
          )}
          {tx.confirmations !== null && (
            <DetailItem label="Confirmations">
              {tx.confirmations.toLocaleString('en-GB')}
              {tx.requiredConfirmations ? ` (${tx.requiredConfirmations} required)` : ''}
            </DetailItem>
          )}
          {tx.signer && (
            <DetailItem label="Sent by">
              <span className="flex max-w-full min-w-0 flex-wrap items-center gap-x-3">
                <HashValue value={tx.signer} label="signer address" />
                <Explorer href={tx.signerUrl}>Address</Explorer>
              </span>
            </DetailItem>
          )}
          <DetailItem label="Signing method">
            {tx.signingMethod ? METHOD[tx.signingMethod] : 'Not recorded (historical record)'}
          </DetailItem>
          {tx.gasUsed && (
            <DetailItem label="Gas used">{Number(tx.gasUsed).toLocaleString('en-GB')}</DetailItem>
          )}
          {tx.gasPriceWei && <DetailItem label="Gas price">{gwei(tx.gasPriceWei)}</DetailItem>}
          {tx.feeNative && (
            <DetailItem label="Transaction fee">
              {tx.feeNative} {tx.nativeSymbol}
              {tx.batchSize ? ' (paid once for the whole batch)' : ''}
            </DetailItem>
          )}
          {tx.batchSize && (
            <DetailItem label="Bulk issuance">
              {tx.batchSize} certificates were issued by this one transaction
            </DetailItem>
          )}
        </dl>
      )}
      {tx.events.length > 0 && (
        <details className="mt-4 rounded-md border bg-muted/30 px-3 py-2 text-sm">
          <summary className="cursor-pointer font-medium">
            Contract event{tx.events.length > 1 ? 's' : ''} (
            {tx.events.map((e) => e.name).join(', ')})
          </summary>
          {tx.events.map((e) => (
            <dl key={e.logIndex} className="mt-3 grid grid-cols-1 gap-2">
              <p className="text-xs text-muted-foreground">
                {e.name} · log #{e.logIndex}
              </p>
              {Object.entries(e.args).map(([k, v]) => (
                <div key={k} className="grid gap-0.5">
                  <dt className="text-xs text-muted-foreground">{k}</dt>
                  <dd className="min-w-0 font-mono text-xs break-all">{v}</dd>
                </div>
              ))}
            </dl>
          ))}
        </details>
      )}
    </section>
  );
}

export function ProofView({ proof }: { proof: BlockchainProof }) {
  const r = proof.registry;
  return (
    <div className="grid gap-4">
      {proof.demo && (
        <p
          role="alert"
          className="rounded-lg border border-destructive/25 bg-red-soft px-3 py-2 text-sm font-medium text-destructive"
        >
          Demo record: issued by an unverified sandbox institution. This is test data, not a real
          credential.
        </p>
      )}
      <TestNetworkNotice chainId={r.chainId} />
      <dl className="grid grid-cols-1 gap-4 rounded-lg border bg-card p-4 sm:grid-cols-2">
        <DetailItem label="Registry">{REGISTRY_TYPE[r.type]}</DetailItem>
        <DetailItem label="Network">
          {r.chainName ?? 'Unknown'}
          {r.chainId !== null ? ` (chain ID ${r.chainId})` : ''}
        </DetailItem>
        <DetailItem label="Registry contract" className="sm:col-span-2">
          {r.address ? (
            <span className="flex max-w-full min-w-0 flex-wrap items-center gap-x-3">
              <HashValue value={r.address} label="registry address" />
              <Explorer href={r.addressUrl}>View contract</Explorer>
            </span>
          ) : (
            <span className="text-muted-foreground">Not anchored yet</span>
          )}
        </DetailItem>
        <DetailItem label="Certificate ID hash" className="sm:col-span-2">
          <HashValue value={proof.fingerprints.certIdHash} label="certificate ID hash" />
        </DetailItem>
        <DetailItem label="Data fingerprint (SHA-256)">
          <HashValue value={proof.fingerprints.dataHash} label="data fingerprint" />
        </DetailItem>
        <DetailItem label="PDF fingerprint (SHA-256)">
          <HashValue value={proof.fingerprints.fileHash} label="PDF fingerprint" />
        </DetailItem>
      </dl>
      <TransactionCard title="Issuance proof" tx={proof.issuance} chainId={r.chainId} />
      {proof.revocation && (
        <TransactionCard title="Revocation proof" tx={proof.revocation} chainId={r.chainId} />
      )}
      <p className="text-xs text-muted-foreground">
        Read from the blockchain {formatDateTime(proof.checkedAt)}. Only fingerprints and public
        chain data are shown; no personal data is stored on-chain.
      </p>
    </div>
  );
}

/** Loads and shows the proof; `enabled=false` waits (e.g. for a button on the public page). */
export function ProofExplorer({
  source,
  enabled = true,
}: {
  source: ProofSource;
  enabled?: boolean;
}) {
  const query = useProof(source, enabled);
  if (!enabled) return null;
  if (query.isLoading) {
    return <Skeleton className="h-48 rounded-xl" aria-label="Reading the blockchain" />;
  }
  if (query.isError || !query.data) {
    return (
      <ErrorState
        error={query.error}
        title="Could not read the blockchain proof"
        onRetry={() => void query.refetch()}
      />
    );
  }
  return (
    <div className="grid gap-3">
      <ProofView proof={query.data} />
      <div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void query.refetch()}
          disabled={query.isFetching}
        >
          <RotateCw /> {query.isFetching ? 'Checking…' : 'Check again'}
        </Button>
      </div>
    </div>
  );
}
