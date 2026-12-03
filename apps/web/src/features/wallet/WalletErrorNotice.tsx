import { useState } from 'react';
import { FormError } from '@/components/form';
import type { WalletProblem } from './walletProblem';

/** A collapsed, copyable technical detail for support. */
export function WalletTechnicalDetails({ details }: { details?: string | null }) {
  const [copied, setCopied] = useState(false);
  if (!details) return null;
  return (
    <details className="text-xs text-muted-foreground">
      <summary className="cursor-pointer select-none">Technical details</summary>
      <div className="mt-1 flex flex-wrap items-center gap-2">
        <code className="rounded bg-muted px-1.5 py-0.5 break-all">{details}</code>
        <button
          type="button"
          className="underline underline-offset-4 hover:text-foreground"
          onClick={() =>
            void navigator.clipboard
              ?.writeText(details)
              .then(() => setCopied(true))
              .catch(() => undefined)
          }
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
    </details>
  );
}

/** The error, and its technical detail when the wallet gave one. */
export function WalletErrorNotice({ problem }: { problem: WalletProblem | null }) {
  if (!problem) return null;
  return (
    <div className="grid gap-1.5">
      <FormError message={problem.message} />
      <WalletTechnicalDetails details={problem.details} />
    </div>
  );
}
