import { CloudOff, Loader2, ServerCrash, WifiOff, X } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { useSlow, type FailureKind } from '@/lib/availability';
import { cn } from '@/lib/utils';

export interface ServerState {
  /** Waiting for an answer (first attempt or a retry), as opposed to having given up. */
  waiting: boolean;
  kind: FailureKind;
  title: string;
  message: string;
}

export function ServerStateIcon({ state, className }: { state: ServerState; className?: string }) {
  const Icon = state.waiting
    ? Loader2
    : state.kind === 'network'
      ? WifiOff
      : state.kind === 'server'
        ? ServerCrash
        : CloudOff;
  return <Icon className={cn('size-5', state.waiting && 'animate-spin', className)} aria-hidden />;
}

/** Floating status card. It is out of the page flow, so it never moves the content under it. */
export function ServerNotice({ state, onRetry }: { state: ServerState; onRetry: () => void }) {
  // Dismissing hides this message only; a different one is shown again
  const [dismissed, setDismissed] = useState<string | null>(null);
  if (dismissed === state.title) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="Server status"
      className="fixed inset-x-3 bottom-3 z-50 flex items-start gap-3 rounded-xl border bg-popover p-4 text-sm text-popover-foreground shadow-lg sm:right-auto sm:left-4 sm:max-w-sm"
    >
      <ServerStateIcon state={state} className="mt-0.5 shrink-0 text-primary" />
      <div className="min-w-0 flex-1">
        <p className="font-medium">{state.title}</p>
        <p className="mt-1 text-xs text-muted-foreground">{state.message}</p>
        <Button type="button" size="sm" variant="outline" className="mt-2" onClick={onRetry}>
          Try again
        </Button>
      </div>
      <Button
        type="button"
        size="icon"
        variant="ghost"
        className="-mt-1 -mr-1 size-7"
        aria-label="Dismiss server status"
        onClick={() => setDismissed(state.title)}
      >
        <X />
      </Button>
    </div>
  );
}

/** Under a submit button: explains a long wait. Nothing is resubmitted automatically. */
export function SlowHint({ active }: { active: boolean }) {
  if (!useSlow(active)) return null;
  return (
    <p role="status" className="text-center text-xs text-muted-foreground">
      Still working. The server may be waking up, which can take up to a minute.
    </p>
  );
}
