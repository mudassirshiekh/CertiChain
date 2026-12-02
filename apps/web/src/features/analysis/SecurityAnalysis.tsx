import type {
  AnalysisCheck,
  AnalysisVerdict,
  CheckStatus,
  SecurityAnalysis as Analysis,
} from '@certichain/shared';
import { Download, Flag, RotateCw, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { ErrorState } from '@/components/page';
import { Pill } from '@/components/status';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { errorMessage } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { reportFile, useAnalysis, useReportSuspicious, type AnalysisInput } from './api';

type Tone = 'neutral' | 'teal' | 'amber' | 'red' | 'navy';

const VERDICT: Record<AnalysisVerdict, { tone: Tone; label: string }> = {
  ORIGINAL: { tone: 'teal', label: 'Original' },
  REGISTERED_ID_ONLY: { tone: 'navy', label: 'Registered, PDF not checked' },
  MODIFIED: { tone: 'red', label: 'Modified' },
  REVOKED: { tone: 'red', label: 'Revoked' },
  EXPIRED: { tone: 'amber', label: 'Expired' },
  PENDING: { tone: 'amber', label: 'Pending' },
  UNKNOWN: { tone: 'neutral', label: 'Unknown' },
  INCONSISTENT: { tone: 'red', label: 'Records disagree' },
  INCONCLUSIVE: { tone: 'neutral', label: 'Inconclusive' },
};

const STATUS: Record<CheckStatus, { tone: Tone; label: string }> = {
  PASSED: { tone: 'teal', label: 'Passed' },
  FAILED: { tone: 'red', label: 'Failed' },
  WARNING: { tone: 'amber', label: 'Warning' },
  UNAVAILABLE: { tone: 'neutral', label: 'Unavailable' },
  NOT_CHECKED: { tone: 'neutral', label: 'Not checked' },
};

const REASONS = [
  ['MODIFIED_PDF', 'The PDF looks edited'],
  ['UNEXPECTED_CERTIFICATE', 'I was not expecting this certificate'],
  ['WRONG_DETAILS', 'The details do not match what I was told'],
  ['OTHER', 'Something else'],
] as const;

function download(a: Analysis) {
  const url = URL.createObjectURL(reportFile(a));
  const link = document.createElement('a');
  link.href = url;
  link.download = `certichain-analysis-${a.code ?? 'unknown'}-${a.generatedAt.slice(0, 10)}.json`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Check({ c }: { c: AnalysisCheck }) {
  const s = STATUS[c.status];
  return (
    <li className="rounded-lg border bg-card p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium">{c.title}</p>
        <Pill tone={s.tone}>{s.label}</Pill>
      </div>
      <p className="mt-1 text-sm text-muted-foreground">{c.explanation}</p>
      {c.evidence.length > 0 && (
        <details className="mt-2 text-xs text-muted-foreground">
          <summary className="cursor-pointer">Evidence</summary>
          <ul className="mt-1 list-disc pl-5">
            {c.evidence.map((e) => (
              <li key={e} className="break-all">
                {e}
              </li>
            ))}
          </ul>
        </details>
      )}
    </li>
  );
}

function ReportForm({ input }: { input: AnalysisInput }) {
  const report = useReportSuspicious();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<(typeof REASONS)[number][0]>('MODIFIED_PDF');
  const [note, setNote] = useState('');
  if (report.isSuccess) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {report.data.duplicate
          ? 'You already reported this recently. Thank you.'
          : 'Thank you. Your report was recorded without any personal details.'}
      </p>
    );
  }
  if (!open) {
    return (
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <Flag /> Report this certificate
      </Button>
    );
  }
  return (
    <form
      className="grid gap-3 rounded-lg border bg-muted/30 p-4"
      onSubmit={(e) => {
        e.preventDefault();
        report.mutate(
          { ...input, reason, note: note.trim() || undefined },
          { onError: (err) => toast.error(errorMessage(err)) },
        );
      }}
    >
      <p className="text-sm text-muted-foreground">
        Reports are anonymous: nothing identifying you or your file is kept. Please do not include
        personal details.
      </p>
      <label className="grid gap-1 text-sm">
        What looks wrong?
        <select
          className="rounded-md border bg-background px-2 py-1.5 text-sm"
          value={reason}
          onChange={(e) => setReason(e.target.value as typeof reason)}
        >
          {REASONS.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label className="grid gap-1 text-sm">
        Note (optional, 300 characters)
        <textarea
          className="min-h-16 rounded-md border bg-background px-2 py-1.5 text-sm"
          maxLength={300}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </label>
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={report.isPending}>
          {report.isPending ? 'Sending…' : 'Send report'}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** An intact record is not a genuine credential unless the issuer's standing passed as well. */
function verdictPill(a: Analysis) {
  const intact = a.verdict === 'ORIGINAL' || a.verdict === 'REGISTERED_ID_ONLY';
  const trusted = a.checks.some((c) => c.id === 'issuer' && c.status === 'PASSED');
  if (intact && a.demo) return { tone: 'amber' as const, label: 'Demo, not genuine' };
  if (intact && !trusted) return { tone: 'amber' as const, label: 'Issuer not confirmed' };
  return VERDICT[a.verdict];
}

export function AnalysisView({ a, input }: { a: Analysis; input: AnalysisInput }) {
  const v = verdictPill(a);
  return (
    <div className="grid gap-4">
      {a.demo && (
        <p
          role="alert"
          className="rounded-lg border border-destructive/25 bg-red-soft px-3 py-2 text-sm font-medium text-destructive"
        >
          Demo record: issued by an unverified sandbox institution. This is test data, not a real
          credential.
        </p>
      )}
      <div className="rounded-lg border bg-card p-4">
        <Pill tone={v.tone}>{v.label}</Pill>
        <h3 className="mt-2 text-base font-semibold">{a.headline}</h3>
        <p className="mt-1 text-sm text-muted-foreground">{a.summary}</p>
        {a.code && a.institutionName && (
          <p className="mt-2 text-xs text-muted-foreground">
            {a.code} · {a.institutionName}
          </p>
        )}
      </div>
      <ul aria-label="Security checks" className="grid gap-2">
        {a.checks.map((c) => (
          <Check key={c.id} c={c} />
        ))}
      </ul>
      {a.reports > 0 && (
        <p className="text-sm text-muted-foreground">
          {a.reports} anonymous verifier {a.reports === 1 ? 'report is' : 'reports are'} on record
          for this certificate. A report is a concern raised by someone, not a finding.
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        {a.disclaimer} Generated {formatDateTime(a.generatedAt)}.
      </p>
      <div className="flex flex-wrap items-start gap-2">
        <Button variant="outline" size="sm" onClick={() => download(a)}>
          <Download /> Download report
        </Button>
        <ReportForm input={input} />
      </div>
    </div>
  );
}

/** On-demand analysis for the public page: runs only when asked, from an ID, a PDF fingerprint, or both. */
export function SecurityAnalysisPanel({ code, fileHash }: AnalysisInput) {
  const [run, setRun] = useState(false);
  const query = useAnalysis({ code, fileHash }, run);
  return (
    <section aria-label="Security analysis" className="grid gap-3 rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <ShieldCheck className="size-4 text-teal" aria-hidden /> Certificate security analysis
          </h2>
          <p className="text-xs text-muted-foreground">
            {fileHash
              ? 'Checks the registration, receipt, events, revocation and issuer, and compares your PDF’s fingerprint (computed on your device; the file is never uploaded).'
              : 'Checks the registration, receipt, events, revocation and issuer. Only the ID was provided, so the PDF is not compared.'}
          </p>
        </div>
        {!run ? (
          <Button size="sm" onClick={() => setRun(true)}>
            Run security analysis
          </Button>
        ) : (
          <Button
            variant="outline"
            size="sm"
            onClick={() => void query.refetch()}
            disabled={query.isFetching}
          >
            <RotateCw /> {query.isFetching ? 'Checking…' : 'Check again'}
          </Button>
        )}
      </div>
      {run && query.isLoading && (
        <Skeleton className="h-40 rounded-xl" aria-label="Analysing the certificate" />
      )}
      {run && query.isError && (
        <ErrorState
          error={query.error}
          title="Could not run the analysis"
          onRetry={() => void query.refetch()}
        />
      )}
      {run && query.data && !query.isError && (
        <AnalysisView a={query.data} input={{ code, fileHash }} />
      )}
    </section>
  );
}
