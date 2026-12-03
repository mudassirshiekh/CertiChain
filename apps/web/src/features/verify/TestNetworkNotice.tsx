import { testNetworkName } from '@certichain/shared';
import { FlaskConical } from 'lucide-react';
import { cn } from '@/lib/utils';

/** Shown for any record anchored on a test network: it verifies, but it is not a production record. */
export function TestNetworkNotice({
  chainId,
  className,
}: {
  chainId: number | null | undefined;
  className?: string;
}) {
  const name = testNetworkName(chainId);
  if (!name) return null;
  return (
    <p
      role="note"
      className={cn(
        'flex items-start gap-2 rounded-lg border border-amber-ink/30 bg-amber-soft px-3 py-2 text-sm text-foreground',
        className,
      )}
    >
      <FlaskConical className="mt-0.5 size-4 shrink-0 text-amber-ink" aria-hidden />
      <span>
        <strong className="font-semibold">Test network: {name}.</strong> This record is not a
        production credential, and test networks carry no long-term guarantee.
      </span>
    </p>
  );
}
