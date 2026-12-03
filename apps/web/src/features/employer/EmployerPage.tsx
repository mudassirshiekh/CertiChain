import { FileDropzone } from '@/components/ui/file-dropzone';
import { SiteHeader } from '@/components/layout/SiteHeader';
import {
  explorerAddressUrl,
  explorerTxUrl,
  type EmployerBatchResponse,
  type EmployerResult,
  type EmployerStatus,
  type EmployerVerifyInput,
} from '@certichain/shared';
import { useMutation } from '@tanstack/react-query';
import { ChevronDown, Download, FileText, Printer, Search, ShieldCheck } from 'lucide-react';
import { useState, type ChangeEvent, type FormEvent } from 'react';
import { Link } from 'react-router';
import { Panel } from '@/components/page';
import { Pill } from '@/components/status';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { AnalysisView } from '@/features/analysis/SecurityAnalysis';
import { LifecycleTimeline } from '@/features/proof/LifecycleTimeline';
import { ProofExplorer } from '@/features/proof/ProofExplorer';
import { api, errorMessage } from '@/lib/api';
import { TestNetworkNotice } from '@/features/verify/TestNetworkNotice';
import { sha256File } from '@/lib/chain';
import { formatDateTime } from '@/lib/format';
import {
  EMPLOYER_MAX_ITEMS,
  STATUS_META,
  STATUS_ORDER,
  extractCodes,
  filterResults,
  resultsToCsv,
  rowOf,
  standingLabel,
} from './lib';

type Item = EmployerVerifyInput['items'][number];
const CODE_FORMAT = /^CC-[2-9A-HJKMNP-Z]{4}(-[2-9A-HJKMNP-Z]{4}){3}$/i;

function useVerifyBatch() {
  return useMutation({
    mutationFn: (items: Item[]) =>
      api.post<EmployerBatchResponse>('/api/public/employer/verify', { items }),
  });
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <SiteHeader />
      <main className="mx-auto grid w-full max-w-5xl flex-1 content-start gap-6 px-4 py-8 sm:py-10">
        {children}
      </main>
    </div>
  );
}

// ── Inputs ──

function PdfNote() {
  return (
    <p className="text-xs text-muted-foreground">
      PDFs are fingerprinted (SHA-256) in your browser. Only the fingerprint is sent: the file never
      leaves your device.
    </p>
  );
}

function SingleForm({ onRun, busy }: { onRun: (items: Item[]) => void; busy: boolean }) {
  const [code, setCode] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const id = code.trim().toUpperCase();
    if (!id && !file) return setError('Enter a certificate ID, choose a PDF, or both.');
    if (id && !CODE_FORMAT.test(id)) {
      return setError('That is not a valid certificate ID. It looks like CC-XXXX-XXXX-XXXX-XXXX.');
    }
    try {
      const fileHash = file ? await sha256File(file) : undefined;
      onRun([{ code: id || undefined, fileHash, label: file?.name.slice(0, 80) }]);
    } catch {
      setError('Could not read that file in this browser.');
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} className="grid gap-4" noValidate>
      <div className="grid gap-1.5">
        <label htmlFor="emp-code" className="text-sm font-medium">
          Certificate ID
        </label>
        <Input
          id="emp-code"
          className="font-mono"
          placeholder="CC-XXXX-XXXX-XXXX-XXXX"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          autoComplete="off"
        />
      </div>
      <div className="grid gap-1.5">
        <label htmlFor="emp-pdf" className="text-sm font-medium">
          Certificate PDF <span className="text-muted-foreground">(optional)</span>
        </label>
        <FileDropzone
          id="emp-pdf"
          label="Certificate PDF"
          accept="application/pdf,.pdf"
          hint="PDF only. It is fingerprinted in your browser and never uploaded."
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          onClear={() => setFile(null)}
        />
        <PdfNote />
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <Button type="submit" className="w-fit" disabled={busy}>
        <ShieldCheck /> {busy ? 'Verifying…' : 'Verify'}
      </Button>
    </form>
  );
}

function BulkForm({ onRun, busy }: { onRun: (items: Item[]) => void; busy: boolean }) {
  const [pasted, setPasted] = useState('');
  const [csvCodes, setCsvCodes] = useState<string[]>([]);
  const [csvName, setCsvName] = useState<string | null>(null);
  const [pdfs, setPdfs] = useState<File[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [hashing, setHashing] = useState(false);

  const codes = [...new Set([...extractCodes(pasted), ...csvCodes])];
  const total = codes.length + pdfs.length;
  const over = total > EMPLOYER_MAX_ITEMS;

  async function onCsv(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    setCsvCodes([]);
    setCsvName(null);
    if (!f) return;
    if (f.size > 1_000_000) return setError('That file is too large. Use a CSV under 1 MB.');
    setError(null);
    setCsvCodes(extractCodes(await f.text()));
    setCsvName(f.name);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (total === 0) return setError('Paste IDs, choose a CSV, or choose PDFs first.');
    if (over) return setError(`Check at most ${EMPLOYER_MAX_ITEMS} credentials at a time.`);
    setHashing(true);
    try {
      const pdfItems: Item[] = [];
      for (const f of pdfs) {
        pdfItems.push({ fileHash: await sha256File(f), label: f.name.slice(0, 80) });
      }
      onRun([...codes.map((code) => ({ code })), ...pdfItems]);
    } catch {
      setError('Could not read one of the PDFs in this browser.');
    } finally {
      setHashing(false);
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} className="grid gap-4" noValidate>
      <div className="grid gap-1.5">
        <label htmlFor="emp-paste" className="text-sm font-medium">
          Paste certificate IDs
        </label>
        <textarea
          id="emp-paste"
          className="min-h-28 rounded-md border bg-background px-3 py-2 font-mono text-sm"
          placeholder="One per line, or separated by commas or spaces"
          value={pasted}
          onChange={(e) => setPasted(e.target.value)}
        />
      </div>
      <div className="grid gap-1.5">
        <label htmlFor="emp-csv" className="text-sm font-medium">
          Or upload a CSV <span className="text-muted-foreground">(any column may hold IDs)</span>
        </label>
        <FileDropzone
          id="emp-csv"
          label="Upload a CSV"
          accept=".csv,.txt,text/csv,text/plain"
          hint="CSV or text file with certificate IDs"
          onChange={(e) => void onCsv(e)}
        />
        {csvName && (
          <p className="text-xs text-muted-foreground">
            {csvName}: {csvCodes.length} ID{csvCodes.length === 1 ? '' : 's'} found
          </p>
        )}
      </div>
      <div className="grid gap-1.5">
        <label htmlFor="emp-pdfs" className="text-sm font-medium">
          Or choose PDFs <span className="text-muted-foreground">(checked by fingerprint)</span>
        </label>
        <FileDropzone
          id="emp-pdfs"
          label="Choose PDFs"
          multiple
          accept="application/pdf,.pdf"
          hint="Several PDFs at once. Fingerprinted in your browser."
          onChange={(e) => setPdfs([...(e.target.files ?? [])])}
          onClear={() => setPdfs([])}
        />
        <PdfNote />
      </div>
      <p className={over ? 'text-sm text-destructive' : 'text-sm text-muted-foreground'}>
        {codes.length} ID{codes.length === 1 ? '' : 's'} and {pdfs.length} PDF
        {pdfs.length === 1 ? '' : 's'} ({total}/{EMPLOYER_MAX_ITEMS})
      </p>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <Button type="submit" className="w-fit" disabled={busy || hashing || over}>
        <ShieldCheck /> {hashing ? 'Fingerprinting…' : busy ? 'Verifying…' : 'Verify all'}
      </Button>
    </form>
  );
}

// ── Results ──

function EvidenceLinks({ r }: { r: EmployerResult }) {
  if (!r.chain) return null;
  const { chainId, registryAddress, issueTxHash, revokeTxHash } = r.chain;
  const link = (href: string | null, text: string) =>
    href ? (
      <a
        href={href}
        target="_blank"
        rel="noreferrer noopener"
        className="underline underline-offset-4"
      >
        {text}
      </a>
    ) : null;
  return (
    <p className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
      {link(explorerAddressUrl(chainId, registryAddress), 'Registry on explorer')}
      {link(explorerTxUrl(chainId, issueTxHash), 'Issuance transaction')}
      {link(explorerTxUrl(chainId, revokeTxHash), 'Revocation transaction')}
    </p>
  );
}

function ResultRow({ r, item }: { r: EmployerResult; item: Item | undefined }) {
  const [open, setOpen] = useState(false);
  const [proof, setProof] = useState(false);
  const meta = STATUS_META[r.status];
  const id = r.code ?? r.inputCode;
  return (
    <li className="rounded-xl border bg-card">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 p-3 text-left sm:p-4"
      >
        <Pill tone={meta.tone}>{meta.label}</Pill>
        <span className="min-w-0 flex-1 truncate font-mono text-sm">
          {id ?? r.label ?? 'PDF fingerprint'}
        </span>
        {r.label && id && <span className="text-xs text-muted-foreground">{r.label}</span>}
        {r.institution && (
          <span className="text-sm text-muted-foreground">{r.institution.name}</span>
        )}
        <ChevronDown
          className={`size-4 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`}
          aria-hidden
        />
      </button>
      {r.analysis?.demo && (
        <p
          role="alert"
          className="mx-3 mb-3 rounded-lg border bg-red-soft px-3 py-2 text-sm sm:mx-4"
        >
          Demo record: issued by an unverified sandbox institution. This is test data, not a real
          credential.
        </p>
      )}
      <TestNetworkNotice chainId={r.chain?.chainId} className="mx-3 mb-3 sm:mx-4" />
      {open && (
        <div className="grid gap-4 border-t p-3 sm:p-4">
          <p className="text-sm">{meta.meaning}</p>
          {r.error && <p className="text-sm text-destructive">{r.error}</p>}
          {r.institution && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Pill tone={r.institution.standing === 'VERIFIED' ? 'teal' : 'amber'}>
                {standingLabel(r.institution.standing)}
              </Pill>
              <span>{r.institution.name}</span>
              {r.institution.profileSlug && (
                <Link
                  to={`/institutions/${r.institution.profileSlug}`}
                  className="underline underline-offset-4"
                >
                  View institution profile
                </Link>
              )}
            </div>
          )}
          <EvidenceLinks r={r} />
          {r.analysis && (
            <AnalysisView
              a={r.analysis}
              input={{ code: r.code ?? undefined, fileHash: item?.fileHash }}
            />
          )}
          {r.code && r.analysis && r.status !== 'UNKNOWN' && r.status !== 'INCONCLUSIVE' && (
            <>
              <Panel title="Lifecycle timeline" bodyClassName="p-4">
                <LifecycleTimeline source={{ kind: 'public', code: r.code }} />
              </Panel>
              <Panel title="Blockchain proof" bodyClassName="p-4">
                {proof ? (
                  <ProofExplorer source={{ kind: 'public', code: r.code }} />
                ) : (
                  <Button variant="outline" size="sm" onClick={() => setProof(true)}>
                    Show blockchain proof
                  </Button>
                )}
              </Panel>
            </>
          )}
        </div>
      )}
    </li>
  );
}

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Results({ batch, items }: { batch: EmployerBatchResponse; items: Item[] }) {
  const [status, setStatus] = useState<EmployerStatus | 'ALL'>('ALL');
  const [query, setQuery] = useState('');
  const shown = filterResults(batch.results, status, query);
  const demo = batch.summary.DEMO > 0;

  return (
    <section aria-label="Verification results" className="grid gap-4 print:hidden">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold">Results</h2>
          <p className="text-xs text-muted-foreground">
            {batch.results.length} credential{batch.results.length === 1 ? '' : 's'} checked{' '}
            {formatDateTime(batch.generatedAt)}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              download(
                `certichain-verification-${batch.generatedAt.slice(0, 10)}.csv`,
                resultsToCsv(batch, shown),
              )
            }
          >
            <Download /> Download CSV
          </Button>
          <Button variant="outline" size="sm" onClick={() => window.print()}>
            <Printer /> Print report
          </Button>
        </div>
      </div>

      {demo && (
        <p role="alert" className="rounded-lg border bg-red-soft px-3 py-2 text-sm font-medium">
          {batch.summary.DEMO} result{batch.summary.DEMO === 1 ? ' is' : 's are'} Demo (sandbox)
          records: test data, not real credentials. They are not counted as valid.
        </p>
      )}

      <div
        className="grid grid-cols-2 gap-2 sm:grid-cols-4"
        role="group"
        aria-label="Filter by status"
      >
        {STATUS_ORDER.map((s) => (
          <button
            key={s}
            type="button"
            aria-pressed={status === s}
            onClick={() => setStatus(status === s ? 'ALL' : s)}
            className={`rounded-lg border p-3 text-left ${status === s ? 'border-primary bg-accent' : 'bg-card'}`}
          >
            <div className="text-xl font-semibold tabular-nums">{batch.summary[s]}</div>
            <div className="text-xs text-muted-foreground">{STATUS_META[s].label}</div>
          </button>
        ))}
      </div>

      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            aria-label="Search results"
            className="pl-9"
            placeholder="Search by ID, label or institution"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        {(status !== 'ALL' || query) && (
          <Button
            variant="ghost"
            onClick={() => {
              setStatus('ALL');
              setQuery('');
            }}
          >
            Clear filters
          </Button>
        )}
      </div>

      {shown.length === 0 ? (
        <p className="rounded-lg border p-6 text-center text-sm text-muted-foreground">
          No results match these filters.
        </p>
      ) : (
        <ul aria-label="Results" className="grid gap-3">
          {shown.map((r) => (
            <ResultRow key={r.index} r={r} item={items[r.index]} />
          ))}
        </ul>
      )}
    </section>
  );
}

/** Printable report: only visible when printing. Timestamps, evidence and limitations included. */
function PrintReport({ batch }: { batch: EmployerBatchResponse }) {
  return (
    <section aria-label="Printable report" className="hidden print:block">
      <h1 className="text-2xl font-semibold">CertiChain verification report</h1>
      <p className="mt-1 text-sm">
        Generated {formatDateTime(batch.generatedAt)} · {batch.results.length} credential
        {batch.results.length === 1 ? '' : 's'}
      </p>
      <p className="mt-2 text-sm">
        {STATUS_ORDER.filter((s) => batch.summary[s] > 0)
          .map((s) => `${STATUS_META[s].label}: ${batch.summary[s]}`)
          .join(' · ')}
      </p>
      <table className="mt-4 w-full border-collapse text-xs">
        <thead>
          <tr className="text-left">
            {['#', 'Certificate ID', 'Status', 'Institution', 'PDF', 'Evidence'].map((h) => (
              <th key={h} className="border-b border-black px-1 py-1">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {batch.results.map((r) => {
            const row = rowOf(r);
            return (
              <tr key={r.index} className="align-top">
                <td className="border-b px-1 py-1">{row.n}</td>
                <td className="border-b px-1 py-1 font-mono break-all">
                  {row.certificateId || row.label}
                </td>
                <td className="border-b px-1 py-1">
                  {row.status}
                  {r.analysis?.demo ? ' (Demo, test data)' : ''}
                </td>
                <td className="border-b px-1 py-1">
                  {row.institution} {row.standing && `(${row.standing})`}
                </td>
                <td className="border-b px-1 py-1">{row.pdfChecked}</td>
                <td className="border-b px-1 py-1 font-mono break-all">
                  {row.network && `${row.network}; `}
                  {row.issueTx && `tx ${row.issueTx}`}
                  {row.note && <div className="font-sans">{row.note}</div>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <h2 className="mt-6 text-sm font-semibold">Limitations</h2>
      <ul className="mt-1 list-disc pl-5 text-xs">
        {batch.limitations.map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>
    </section>
  );
}

export function EmployerPage() {
  const verify = useVerifyBatch();
  const [items, setItems] = useState<Item[]>([]);

  function run(next: Item[]) {
    setItems(next);
    verify.mutate(next);
  }

  return (
    <Shell>
      <div className="grid gap-2 print:hidden">
        <h1 className="flex items-center gap-2 text-2xl font-semibold">
          <FileText className="size-6 text-teal" aria-hidden /> Employer verification
        </h1>
        <p className="max-w-3xl text-sm text-muted-foreground">
          Check certificates one by one or in bulk against the blockchain. You only enter
          certificate IDs or PDFs; nothing about recipients is looked up, and PDFs never leave your
          device.
        </p>
      </div>

      <div className="rounded-xl border bg-card p-4 sm:p-5 print:hidden">
        <Tabs defaultValue="single">
          <TabsList>
            <TabsTrigger value="single">Single certificate</TabsTrigger>
            <TabsTrigger value="bulk">Bulk verification</TabsTrigger>
          </TabsList>
          <TabsContent value="single" className="pt-4">
            <SingleForm onRun={run} busy={verify.isPending} />
          </TabsContent>
          <TabsContent value="bulk" className="pt-4">
            <BulkForm onRun={run} busy={verify.isPending} />
          </TabsContent>
        </Tabs>
      </div>

      {verify.isPending && (
        <p role="status" className="text-sm text-muted-foreground print:hidden">
          Checking the blockchain…
        </p>
      )}
      {verify.isError && (
        <p role="alert" className="rounded-lg border bg-red-soft px-3 py-2 text-sm print:hidden">
          {errorMessage(verify.error)}
        </p>
      )}
      {verify.data && (
        <>
          <Results batch={verify.data} items={items} />
          <PrintReport batch={verify.data} />
          <details className="rounded-lg border p-3 text-sm print:hidden">
            <summary className="cursor-pointer font-medium">Limitations of these results</summary>
            <ul className="mt-2 list-disc pl-5 text-muted-foreground">
              {verify.data.limitations.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          </details>
        </>
      )}
    </Shell>
  );
}
