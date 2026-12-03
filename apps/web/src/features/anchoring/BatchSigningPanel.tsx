import { shortAddress } from '@certichain/shared';
import { useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  CircleDashed,
  ExternalLink,
  KeyRound,
  Loader2,
  TriangleAlert,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Panel } from '@/components/page';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { batchKeys } from '@/features/batches/api';
import { certificateKeys } from '@/features/certificates/api';
import { formatNumber } from '@/lib/format';
import type { BatchDetail, BatchSigningChunk } from '@/lib/types';
import { anchoringKeys, recheckSigning } from './api';
import { WalletTechnicalDetails } from '@/features/wallet/WalletErrorNotice';
import { formatNative, PHASE_TEXT, useSignJob, type SignPhase } from './useSignJob';

const STATUS_TEXT: Record<BatchSigningChunk['status'], string> = {
  QUEUED: 'Queued',
  AWAITING_SIGNATURE: 'Waiting for your signature',
  SUBMITTED: 'Confirming on-chain…',
  CONFIRMED: 'Signed and confirmed',
  FAILED: 'Failed',
};

/**
 * Wallet-signed bulk issuance: the batch is anchored in chunks, one MetaMask approval per chunk.
 * Progress comes from the server's own records, so a closed tab, a rejected signature or a different
 * authorised wallet can resume exactly where it stopped. Nothing is ever signed by the server.
 */
export function BatchSigningPanel({ batch }: { batch: BatchDetail }) {
  const signing = batch.signing;
  const qc = useQueryClient();
  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: batchKeys.detail(batch.id) }),
      qc.invalidateQueries({ queryKey: anchoringKeys.open }),
      qc.invalidateQueries({ queryKey: certificateKeys.all }),
    ]);
  const signer = useSignJob(refresh);
  const [current, setCurrent] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const cancel = useRef(false);

  // Chunks already sent: keep checking them against the chain (also after a page reload)
  const submitted = signing?.chunks.filter((c) => c.status === 'SUBMITTED') ?? [];
  const submittedKey = submitted.map((c) => c.id).join(',');
  useEffect(() => {
    if (!submittedKey) return;
    let alive = true;
    const timer = setInterval(() => {
      void Promise.all(
        submittedKey.split(',').map((id) => recheckSigning(id).catch(() => null)),
      ).then(() => alive && void refresh());
    }, 3000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [submittedKey]);

  if (!signing) return null;
  const awaiting = signing.chunks.filter((c) => c.status === 'AWAITING_SIGNATURE');
  const done = signing.confirmed;
  const percent = signing.total ? Math.round((done / signing.total) * 100) : 0;
  const busy = signer.phase !== 'idle' || running;
  const index = (id: string) => signing.chunks.findIndex((c) => c.id === id) + 1;

  async function signOne(chunk: BatchSigningChunk) {
    setCurrent(chunk.id);
    const outcome = await signer.sign(chunk.id);
    if (outcome === 'pending') return signer.waitConfirmed(chunk.id);
    return outcome === 'confirmed';
  }

  async function signNext() {
    const next = awaiting[0];
    if (!next) return;
    cancel.current = false;
    setRunning(true);
    try {
      await signOne(next);
    } finally {
      setRunning(false);
      setCurrent(null);
    }
  }

  /** One approval after another; stops at the first rejection or problem so nothing is skipped. */
  async function signAll() {
    cancel.current = false;
    setRunning(true);
    try {
      for (const chunk of awaiting) {
        if (cancel.current) break;
        if (!(await signOne(chunk))) break;
      }
    } finally {
      setRunning(false);
      setCurrent(null);
    }
  }

  const fee = formatNative(signer.estimate?.maxFeeWei);

  return (
    <Panel
      title="Wallet signatures"
      description="Your institution signs with its own wallet. The server prepares each chunk and checks every transaction on the blockchain before a certificate is marked issued."
    >
      <div className="grid gap-4">
        <div>
          <div className="mb-2 flex items-baseline justify-between text-sm">
            <span>
              {formatNumber(done)} of {formatNumber(signing.total)} signature
              {signing.total === 1 ? '' : 's'} confirmed
            </span>
            <span className="text-muted-foreground tabular">{percent}%</span>
          </div>
          <Progress value={percent} aria-label="Signature progress" />
        </div>

        {signing.preparing > 0 && (
          <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden />
            Generating documents for {formatNumber(signing.preparing)} more certificate
            {signing.preparing === 1 ? '' : 's'}. More chunks will appear here.
          </p>
        )}

        <ul className="grid gap-2 text-sm" aria-label="Signature chunks">
          {signing.chunks.map((c, i) => (
            <li
              key={c.id}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border bg-card px-3 py-2"
            >
              {c.status === 'CONFIRMED' ? (
                <CheckCircle2 className="size-4 shrink-0 text-teal" aria-hidden />
              ) : c.status === 'SUBMITTED' || current === c.id ? (
                <Loader2 className="size-4 shrink-0 animate-spin" aria-hidden />
              ) : (
                <CircleDashed className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              )}
              <span className="font-medium">
                Chunk {i + 1} of {signing.total}
              </span>
              <span className="text-muted-foreground">
                {formatNumber(c.certificates)} certificate{c.certificates === 1 ? '' : 's'}
              </span>
              <span className="text-muted-foreground">· {STATUS_TEXT[c.status]}</span>
              {c.txHash && (
                <span className="flex items-center gap-1.5 font-mono text-xs" title={c.txHash}>
                  {shortAddress(c.txHash)}
                  {c.explorerUrl && (
                    <a
                      href={c.explorerUrl}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={`View chunk ${i + 1} transaction in the explorer`}
                      className="text-foreground"
                    >
                      <ExternalLink className="size-3" aria-hidden />
                    </a>
                  )}
                </span>
              )}
              {c.status === 'CONFIRMED' && c.signerAddress && (
                <span className="font-mono text-xs text-muted-foreground" title={c.signerAddress}>
                  by {shortAddress(c.signerAddress)}
                </span>
              )}
              {c.status === 'AWAITING_SIGNATURE' && c.lastError && (
                <span className="w-full text-xs text-destructive">{c.lastError}</span>
              )}
            </li>
          ))}
        </ul>

        {signer.estimate && busy && (
          <p className="text-sm text-muted-foreground" role="status">
            This transaction anchors {signer.estimate.count ?? ''} certificate
            {signer.estimate.count === 1 ? '' : 's'}
            {fee ? ` · network fee up to about ${fee} of the native coin` : ''}.
          </p>
        )}

        {signer.error && (
          <p role="alert" className="flex items-start gap-2 text-sm text-destructive">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            {signer.error}
          </p>
        )}
        {signer.error && <WalletTechnicalDetails details={signer.errorDetails} />}

        {awaiting.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={() => void signNext()} disabled={busy}>
              {busy ? (
                <>
                  <Loader2 className="animate-spin" aria-hidden />{' '}
                  {signer.phase !== 'idle'
                    ? PHASE_TEXT[signer.phase as Exclude<SignPhase, 'idle'>]
                    : 'Working…'}
                </>
              ) : (
                <>
                  <KeyRound aria-hidden />{' '}
                  {signer.error ? 'Sign again' : `Sign chunk ${index(awaiting[0]!.id)} in MetaMask`}
                </>
              )}
            </Button>
            {awaiting.length > 1 && (
              <Button variant="outline" onClick={() => void signAll()} disabled={busy}>
                Sign all {awaiting.length} remaining
              </Button>
            )}
            {signer.sentHash && !busy && (
              <Button variant="outline" onClick={() => void signer.retryReport()}>
                Check my sent transaction
              </Button>
            )}
          </div>
        )}
        {awaiting.length === 0 && signing.submitted === 0 && signing.preparing === 0 && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <CheckCircle2 className="size-4 text-teal" aria-hidden /> Every chunk has been signed
            and confirmed.
          </p>
        )}
      </div>
    </Panel>
  );
}
