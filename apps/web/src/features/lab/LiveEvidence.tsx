import type { LabExample } from '@certichain/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { Panel } from '@/components/page';
import { Pill } from '@/components/status';
import { Skeleton } from '@/components/ui/skeleton';
import { LifecycleTimeline } from '@/features/proof/LifecycleTimeline';
import { ProofExplorer } from '@/features/proof/ProofExplorer';
import { api } from '@/lib/api';

function useExamples() {
  return useQuery({
    queryKey: ['lab', 'examples'],
    queryFn: ({ signal }) =>
      api.get<{ data: LabExample[] }>('/api/public/verify/lab/examples', undefined, signal),
    retry: false,
  });
}

/**
 * Real, read-only evidence: demo certificates that exist on the public test network, read live
 * through the same proof and timeline services used everywhere else. Nothing here is simulated.
 */
export function LiveEvidence() {
  const examples = useExamples();
  const [code, setCode] = useState<string | null>(null);
  const list = examples.data?.data ?? [];
  const selected = code ?? list[0]?.code ?? null;
  return (
    <section id="live" aria-labelledby="live-title" className="scroll-mt-20">
      <Panel
        title={
          <span id="live-title" className="flex flex-wrap items-center gap-2">
            6. Live blockchain evidence <Pill tone="teal">Real, read-only</Pill>
          </span>
        }
        description="These are real demo certificates recorded on a public test blockchain. The data below is read from the blockchain right now: transaction hashes, blocks, fees and events are exactly what the chain holds. Test coins have no monetary value."
        bodyClassName="p-5"
      >
        {examples.isLoading && (
          <Skeleton className="h-32 rounded-lg" aria-label="Loading examples" />
        )}
        {examples.isError && (
          <p role="alert" className="text-sm text-destructive">
            Could not load the live examples just now. The simulations above still work.
          </p>
        )}
        {examples.isSuccess && list.length === 0 && (
          <p className="text-sm text-muted-foreground">
            No live demo certificates are available on this server, so nothing is shown here rather
            than inventing it.
          </p>
        )}
        {list.length > 0 && selected && (
          <div className="grid gap-4">
            <div
              role="group"
              aria-label="Choose a demo certificate"
              className="flex flex-wrap gap-2"
            >
              {list.map((e) => (
                <button
                  key={e.code}
                  type="button"
                  aria-pressed={e.code === selected}
                  onClick={() => setCode(e.code)}
                  className={`rounded-lg border px-3 py-2 text-left text-xs transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none ${
                    e.code === selected ? 'border-teal bg-teal-soft' : ''
                  }`}
                >
                  <span className="block font-mono">{e.code}</span>
                  <span className="text-muted-foreground">
                    {e.status === 'REVOKED' ? 'Revoked' : 'Active'} · {e.institutionName}
                  </span>
                </button>
              ))}
            </div>
            <p className="text-sm text-muted-foreground">
              Anyone can check this certificate on the{' '}
              <Link className="underline underline-offset-4" to={`/verify/${selected}`}>
                public verification page
              </Link>
              .
            </p>
            <h3 className="text-sm font-semibold">Lifecycle timeline</h3>
            <LifecycleTimeline key={`t-${selected}`} source={{ kind: 'public', code: selected }} />
            <h3 className="text-sm font-semibold">Blockchain proof</h3>
            <ProofExplorer key={`p-${selected}`} source={{ kind: 'public', code: selected }} />
          </div>
        )}
      </Panel>
    </section>
  );
}
