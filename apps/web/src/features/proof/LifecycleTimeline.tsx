import type { CertificateTimeline, LifecycleEvent } from '@certichain/shared';
import { Link2, Server } from 'lucide-react';
import { ErrorState } from '@/components/page';
import { Pill } from '@/components/status';
import { Skeleton } from '@/components/ui/skeleton';
import { formatDateTime, humanize, shortHash } from '@/lib/format';
import { useTimeline, type ProofSource } from './api';

function Badge({ e }: { e: LifecycleEvent }) {
  if (e.source === 'OFFCHAIN') return <Pill tone="neutral">Off-chain record</Pill>;
  return e.verified ? (
    <Pill tone="teal">On-chain · verified</Pill>
  ) : (
    <Pill tone="amber">On-chain · not verified</Pill>
  );
}

function Entry({ e, last }: { e: LifecycleEvent; last: boolean }) {
  const onchain = e.source === 'ONCHAIN';
  return (
    <li className="relative flex gap-3 pb-6 last:pb-0">
      {!last && <span aria-hidden className="absolute top-7 bottom-0 left-[13px] w-px bg-border" />}
      <span
        aria-hidden
        className={`relative z-10 mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full border ${
          onchain && e.verified
            ? 'border-teal bg-teal-soft text-teal'
            : onchain
              ? 'border-amber bg-amber-soft text-amber'
              : 'bg-muted text-muted-foreground'
        }`}
      >
        {onchain ? <Link2 className="size-3.5" /> : <Server className="size-3.5" />}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <p className="text-sm font-medium">{e.title}</p>
          <Badge e={e} />
        </div>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {e.at ? formatDateTime(e.at) : 'Waiting: not on the blockchain yet'}
          {e.actor ? ` · ${e.actor.name} (${humanize(e.actor.role)})` : ''}
        </p>
        {e.detail && <p className="mt-1 text-sm break-all text-muted-foreground">{e.detail}</p>}
        {e.relatedCode && (
          <p className="mt-1 text-xs text-muted-foreground">
            Related certificate: <span className="font-mono">{e.relatedCode}</span>
          </p>
        )}
        {e.txHash && (
          <p className="mt-1 flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
            <span className="font-mono" title={e.txHash}>
              {shortHash(e.txHash)}
            </span>
            {e.blockNumber && <span>Block {e.blockNumber}</span>}
            {e.explorerUrl && (
              <a
                href={e.explorerUrl}
                target="_blank"
                rel="noreferrer noopener"
                className="text-foreground underline-offset-4 hover:underline"
              >
                View on explorer
              </a>
            )}
          </p>
        )}
      </div>
    </li>
  );
}

export function TimelineView({ timeline }: { timeline: CertificateTimeline }) {
  const { events } = timeline;
  return (
    <div className="grid gap-3">
      {timeline.demo && (
        <p
          role="alert"
          className="rounded-lg border border-destructive/25 bg-red-soft px-3 py-2 text-sm font-medium text-destructive"
        >
          Demo record: issued by an unverified sandbox institution. This is test data, not a real
          credential.
        </p>
      )}
      <ol aria-label="Certificate lifecycle">
        {events.map((e, i) => (
          <Entry key={e.id} e={e} last={i === events.length - 1} />
        ))}
      </ol>
      <p className="text-xs text-muted-foreground">
        Times are UTC. “On-chain · verified” means the blockchain receipt and event were read and
        matched just now; “Off-chain record” is CertiChain’s own log.
        {timeline.historyIncomplete &&
          ' Earlier history for this record was not recorded, so only the events above are shown.'}
      </p>
    </div>
  );
}

export function LifecycleTimeline({
  source,
  enabled = true,
}: {
  source: ProofSource;
  enabled?: boolean;
}) {
  const query = useTimeline(source, enabled);
  if (!enabled) return null;
  if (query.isLoading)
    return <Skeleton className="h-40 rounded-xl" aria-label="Loading the timeline" />;
  if (query.isError || !query.data) {
    return (
      <ErrorState
        error={query.error}
        title="Could not load the timeline"
        onRetry={() => void query.refetch()}
      />
    );
  }
  return <TimelineView timeline={query.data} />;
}
