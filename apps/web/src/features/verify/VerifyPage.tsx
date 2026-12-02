import { SiteHeader } from '@/components/layout/SiteHeader';
import { CERTIFICATE_CODE_REGEX, certIdHash as certIdHashOf } from '@certichain/shared';
import { useQuery } from '@tanstack/react-query';
import {
  CircleHelp,
  ExternalLink,
  FileCheck2,
  FileX2,
  Lock,
  SearchCheck,
  ShieldAlert,
  ShieldCheck,
  ShieldX,
  Upload,
} from 'lucide-react';
import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { HashValue } from '@/components/controls';
import { DetailItem } from '@/components/page';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  chainRegistries,
  lookupByCode,
  lookupByFileHash,
  settingsForRegistry,
  sha256File,
  type ChainSettings,
  type OnchainRecord,
} from '@/lib/chain';
import { SecurityAnalysisPanel } from '@/features/analysis/SecurityAnalysis';
import { LifecycleTimeline } from '@/features/proof/LifecycleTimeline';
import { ProofExplorer } from '@/features/proof/ProofExplorer';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';

type Tone = 'valid' | 'revoked' | 'invalid' | 'unknown';

function ResultCard({
  tone,
  icon,
  title,
  children,
}: {
  tone: Tone;
  icon: ReactNode;
  title: string;
  children?: ReactNode;
}) {
  const styles: Record<Tone, string> = {
    valid: 'border-teal-ink/25 bg-teal-soft',
    revoked: 'border-destructive/25 bg-red-soft',
    invalid: 'border-destructive/25 bg-red-soft',
    unknown: 'border-border bg-muted/50',
  };
  return (
    <div role="status" aria-live="polite" className={cn('rounded-xl border p-5', styles[tone])}>
      <div className="flex items-start gap-3">
        <span className="mt-0.5 shrink-0">{icon}</span>
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-semibold text-foreground">{title}</h2>
          {children && <div className="mt-2 text-sm text-muted-foreground">{children}</div>}
        </div>
      </div>
    </div>
  );
}

function RecordDetails({ record, settings }: { record: OnchainRecord; settings: ChainSettings }) {
  return (
    <dl className="mt-4 grid grid-cols-1 gap-4 rounded-lg border bg-card p-4 sm:grid-cols-2">
      <DetailItem label="Recorded on-chain">
        {formatDateTime(record.issuedAt.toISOString())}
      </DetailItem>
      <DetailItem label="Status">
        {record.revokedAt ? `Revoked ${formatDateTime(record.revokedAt.toISOString())}` : 'Active'}
      </DetailItem>
      <DetailItem label="Issuer ID">
        <HashValue value={record.issuerId} label="issuer ID" />
      </DetailItem>
      <DetailItem label="PDF fingerprint">
        <HashValue value={record.fileHash} label="PDF fingerprint" />
      </DetailItem>
      <DetailItem label="Registry contract" className="sm:col-span-2">
        <span className="flex max-w-full min-w-0 flex-wrap items-center gap-2">
          <HashValue value={settings.registryAddress} label="contract address" />
          {settings.explorerUrl && (
            <a
              href={`${settings.explorerUrl}/address/${settings.registryAddress}`}
              target="_blank"
              rel="noreferrer noopener"
              className="inline-flex items-center gap-1 text-xs text-foreground underline-offset-4 hover:underline"
            >
              View on block explorer <ExternalLink className="size-3" />
            </a>
          )}
        </span>
      </DetailItem>
    </dl>
  );
}

/** Sandbox (Demo Mode) records are flagged by the API; the blockchain alone cannot say so. */
function DemoNotice({ demo }: { demo: boolean }) {
  if (!demo) return null;
  return (
    <p
      role="alert"
      className="mt-3 rounded-lg border border-destructive/25 bg-red-soft px-3 py-2 text-sm font-medium text-destructive"
    >
      Demo record: issued by an unverified sandbox institution. This is test data, not a real
      credential.
    </p>
  );
}

/** The full blockchain evidence (transactions, events, fees) is read only when asked for. */
function ProofToggle({ code }: { code: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="grid gap-3">
      <div>
        <Button variant="outline" size="sm" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
          {open ? 'Hide blockchain proof' : 'Show blockchain proof'}
        </Button>
      </div>
      {open && <h3 className="text-sm font-semibold">Lifecycle timeline</h3>}
      <LifecycleTimeline source={{ kind: 'public', code }} enabled={open} />
      {open && <h3 className="text-sm font-semibold">Blockchain proof</h3>}
      <ProofExplorer source={{ kind: 'public', code }} enabled={open} />
    </div>
  );
}

/**
 * The API says which registry holds a record (so sandbox and historical records are read from the
 * right chain); the blockchain itself is still the only source of the verdict. If the API cannot be
 * reached the default registry is used.
 */
function CodeResult({ code, registries }: { code: string; registries: ChainSettings[] }) {
  const meta = useQuery({
    queryKey: ['verify', 'meta', code],
    queryFn: ({ signal }) =>
      api.get<{
        certificate: {
          demo: boolean;
          institutionName?: string;
          institutionSlug?: string | null;
          registry?: { chainId: number; address: string } | null;
        };
      }>(`/api/public/verify/certificates/${encodeURIComponent(code)}`, undefined, signal),
    retry: false,
  });
  if (meta.isLoading)
    return <Skeleton className="h-40 rounded-xl" aria-label="Checking the blockchain" />;
  const settings = settingsForRegistry(registries, meta.data?.certificate.registry);
  if (!settings) {
    return (
      <ResultCard
        tone="unknown"
        icon={<CircleHelp className="size-5 text-muted-foreground" />}
        title="This record is on a registry this site cannot read"
      >
        This certificate is recorded on a different blockchain registry than the ones this page is
        connected to, so it cannot be checked here. It is not being treated as valid or invalid.
      </ResultCard>
    );
  }
  return (
    <div className="grid gap-4">
      <CodeLookup code={code} settings={settings} demo={!!meta.data?.certificate.demo} />
      {meta.data?.certificate.institutionSlug && (
        <p className="text-sm text-muted-foreground">
          Issued by{' '}
          <Link
            to={`/institutions/${meta.data.certificate.institutionSlug}`}
            className="font-medium text-foreground underline underline-offset-4"
          >
            {meta.data.certificate.institutionName}
          </Link>{' '}
          · View institution profile
        </p>
      )}
      {meta.data && <SecurityAnalysisPanel code={code} />}
      {meta.data && <ProofToggle code={code} />}
    </div>
  );
}

function CodeLookup({
  code,
  settings,
  demo,
}: {
  code: string;
  settings: ChainSettings;
  demo: boolean;
}) {
  const query = useQuery({
    queryKey: ['verify', 'code', settings.chainId, code],
    queryFn: ({ signal }) => lookupByCode(settings, code, signal),
    retry: 1,
  });
  if (query.isLoading)
    return <Skeleton className="h-40 rounded-xl" aria-label="Checking the blockchain" />;
  if (query.isError) {
    return (
      <ResultCard
        tone="unknown"
        icon={<CircleHelp className="size-5 text-muted-foreground" />}
        title="Could not check right now"
      >
        {(query.error as Error).message}{' '}
        <button
          type="button"
          className="text-foreground underline underline-offset-4"
          onClick={() => query.refetch()}
        >
          Try again
        </button>
      </ResultCard>
    );
  }
  const record = query.data?.record;
  if (!record) {
    return (
      <ResultCard
        tone="invalid"
        icon={<ShieldX className="size-5 text-destructive" />}
        title="No blockchain record for this ID"
      >
        <p>
          <span className="font-mono text-foreground">{code}</span> is not registered on the
          blockchain. If it was issued in the last few minutes it may still be anchoring. Otherwise,
          treat this certificate as unverified and contact the issuing institution.
        </p>
      </ResultCard>
    );
  }
  if (record.revokedAt) {
    return (
      <ResultCard
        tone="revoked"
        icon={<ShieldAlert className="size-5 text-destructive" />}
        title="This certificate has been revoked"
      >
        <p>
          It was genuinely issued, but the institution revoked it on{' '}
          {formatDateTime(record.revokedAt.toISOString())}. It should no longer be relied on.
        </p>
        <RecordDetails record={record} settings={settings} />
        <DemoNotice demo={demo} />
      </ResultCard>
    );
  }
  return (
    <ResultCard
      tone="valid"
      icon={<ShieldCheck className="size-5 text-teal" />}
      title="Registered and not revoked"
    >
      <p>
        <span className="font-mono text-foreground">{code}</span> was anchored on the blockchain on{' '}
        {formatDateTime(record.issuedAt.toISOString())} and has not been revoked. To confirm a PDF
        copy has not been altered, check the file too.
      </p>
      <RecordDetails record={record} settings={settings} />
      <DemoNotice demo={demo} />
    </ResultCard>
  );
}

function FileCheck({
  registries,
  expectedCode,
}: {
  registries: ChainSettings[];
  expectedCode?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<
    | { kind: 'idle' }
    | { kind: 'checking'; name: string }
    | { kind: 'error'; message: string }
    | {
        kind: 'done';
        name: string;
        hash: string;
        certIdHash: string | null;
        record: OnchainRecord | null;
        settings: ChainSettings;
        demo: boolean;
      }
  >({ kind: 'idle' });

  async function check(file: File | undefined) {
    if (!file) return;
    if (file.type && file.type !== 'application/pdf' && !/\.pdf$/i.test(file.name)) {
      return setState({ kind: 'error', message: 'Choose the certificate PDF file.' });
    }
    if (file.size > 20 * 1024 * 1024)
      return setState({
        kind: 'error',
        message: 'That file is too large to be a CertiChain certificate.',
      });
    setState({ kind: 'checking', name: file.name });
    try {
      const hash = await sha256File(file);
      // The PDF could be anchored on any registry this site reads: ask each until one has it
      let found: Awaited<ReturnType<typeof lookupByFileHash>> | null = null;
      let at = registries[0]!;
      let unreachable = 0;
      for (const s of registries) {
        try {
          const r = await lookupByFileHash(s, hash);
          if (r.record) {
            found = r;
            at = s;
            break;
          }
        } catch {
          unreachable++;
        }
      }
      if (!found && unreachable > 0) {
        throw new Error('Could not reach every blockchain network. Please try again.');
      }
      // Sandbox (Demo Mode) status is not on the chain: ask the API about this fingerprint
      let demo = false;
      if (found?.record) {
        demo = await api
          .get<{ certificate: { demo: boolean } }>(`/api/public/verify/files/${hash}`)
          .then((r) => !!r.certificate.demo)
          .catch(() => false);
      }
      setState({
        kind: 'done',
        demo,
        name: file.name,
        hash,
        certIdHash: found?.certIdHash ?? null,
        record: found?.record ?? null,
        settings: at,
      });
    } catch (err) {
      setState({
        kind: 'error',
        message: (err as Error).message || 'Verification failed. Please try again.',
      });
    }
  }

  // The PDF is registered, but is it the certificate this page was opened for?
  const mismatch =
    state.kind === 'done' &&
    !!state.record &&
    !!expectedCode &&
    state.certIdHash !== null &&
    state.certIdHash.toLowerCase() !== certIdHashOf(expectedCode).toLowerCase();

  return (
    <div className="grid gap-4">
      <div
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          void check(e.dataTransfer.files[0]);
        }}
        className="flex flex-col items-center rounded-xl border border-dashed bg-muted/30 px-6 py-10 text-center"
      >
        <Upload className="mb-3 size-6 text-muted-foreground" aria-hidden />
        <p className="text-sm font-medium">Drop the certificate PDF here</p>
        <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
          <Lock className="size-3" aria-hidden /> The file is checked on your device and never
          uploaded.
        </p>
        <input
          ref={inputRef}
          type="file"
          accept="application/pdf,.pdf"
          className="sr-only"
          aria-label="Choose certificate PDF"
          onChange={(e) => {
            void check(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        <Button
          variant="outline"
          size="sm"
          className="mt-4"
          onClick={() => inputRef.current?.click()}
          disabled={state.kind === 'checking'}
        >
          {state.kind === 'checking' ? 'Checking…' : 'Choose PDF'}
        </Button>
      </div>

      {state.kind === 'error' && (
        <ResultCard
          tone="unknown"
          icon={<CircleHelp className="size-5 text-muted-foreground" />}
          title="Could not check this file"
        >
          {state.message}
        </ResultCard>
      )}
      {state.kind === 'done' &&
        (!state.record ? (
          <ResultCard
            tone="invalid"
            icon={<FileX2 className="size-5 text-destructive" />}
            title="This file does not match any registered certificate"
          >
            <p>
              <span className="font-medium text-foreground">{state.name}</span> may have been
              edited, re-saved or exported again, or it was not issued through CertiChain. Even a
              one-character change produces a completely different fingerprint.
            </p>
            <p className="mt-3 text-xs">
              File fingerprint: <HashValue value={state.hash} label="file fingerprint" />
            </p>
          </ResultCard>
        ) : mismatch ? (
          <ResultCard
            tone="invalid"
            icon={<ShieldAlert className="size-5 text-destructive" />}
            title="This PDF belongs to a different certificate"
          >
            The file is a genuine CertiChain certificate, but not{' '}
            <span className="font-mono text-foreground">{expectedCode}</span>.
          </ResultCard>
        ) : state.record.revokedAt ? (
          <ResultCard
            tone="revoked"
            icon={<ShieldAlert className="size-5 text-destructive" />}
            title="Authentic file, but the certificate was revoked"
          >
            <p>
              The PDF is unmodified, but the institution revoked this certificate on{' '}
              {formatDateTime(state.record.revokedAt.toISOString())}.
            </p>
            <RecordDetails record={state.record} settings={state.settings} />
            <DemoNotice demo={state.demo} />
          </ResultCard>
        ) : (
          <ResultCard
            tone="valid"
            icon={<FileCheck2 className="size-5 text-teal" />}
            title="Authentic and unmodified"
          >
            <p>
              <span className="font-medium text-foreground">{state.name}</span> exactly matches a
              certificate anchored on the blockchain on{' '}
              {formatDateTime(state.record.issuedAt.toISOString())}, and it has not been revoked.
            </p>
            <RecordDetails record={state.record} settings={state.settings} />
            <DemoNotice demo={state.demo} />
          </ResultCard>
        ))}
      {state.kind === 'done' && (
        <SecurityAnalysisPanel key={state.hash} code={expectedCode} fileHash={state.hash} />
      )}
    </div>
  );
}

export function VerifyPage() {
  const params = useParams();
  const navigate = useNavigate();
  const code = params.code?.toUpperCase();
  const validCode = code && CERTIFICATE_CODE_REGEX.test(code) ? code : null;
  const [draft, setDraft] = useState(code ?? '');
  const [inputError, setInputError] = useState<string | null>(
    code && !validCode ? 'That is not a valid certificate ID.' : null,
  );
  const registries = chainRegistries();

  function submit(e: FormEvent) {
    e.preventDefault();
    const value = draft.trim().toUpperCase();
    if (!CERTIFICATE_CODE_REGEX.test(value)) {
      setInputError('Enter the ID printed on the certificate, e.g. CC-7K3M-9QX2-WD4P-HN8T.');
      return;
    }
    setInputError(null);
    navigate(`/verify/${value}`);
  }

  return (
    <div className="flex min-h-dvh flex-col">
      <SiteHeader />
      <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-10 sm:py-14">
        <div className="mb-8 text-center">
          <div className="mx-auto mb-4 flex size-11 items-center justify-center rounded-full bg-teal-soft">
            <SearchCheck className="size-5 text-teal" aria-hidden />
          </div>
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
            Verify a certificate
          </h1>
          <p className="mx-auto mt-2 max-w-lg text-sm text-muted-foreground">
            Checked directly against the public blockchain record, not CertiChain’s servers.
            Personal details are never stored on-chain.
          </p>
        </div>

        {registries.length === 0 ? (
          <ResultCard
            tone="unknown"
            icon={<CircleHelp className="size-5 text-muted-foreground" />}
            title="Verification is not available yet"
          >
            This deployment has not been connected to a blockchain network. Contact the institution
            that issued the certificate.
          </ResultCard>
        ) : (
          <Tabs defaultValue="id" className="gap-5">
            <TabsList className="mx-auto">
              <TabsTrigger value="id">Certificate ID</TabsTrigger>
              <TabsTrigger value="pdf">PDF file</TabsTrigger>
            </TabsList>
            <TabsContent value="id" className="grid gap-5">
              <form onSubmit={submit} noValidate className="grid gap-1.5">
                <Label htmlFor="verify-code" className="sr-only">
                  Certificate ID
                </Label>
                <div className="flex gap-2">
                  <Input
                    id="verify-code"
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    placeholder="CC-XXXX-XXXX-XXXX-XXXX"
                    className="h-10 font-mono uppercase"
                    autoComplete="off"
                    spellCheck={false}
                    aria-invalid={!!inputError}
                    aria-describedby={inputError ? 'verify-code-error' : undefined}
                  />
                  <Button type="submit" className="h-10 px-5">
                    Verify
                  </Button>
                </div>
                {inputError && (
                  <p id="verify-code-error" role="alert" className="text-xs text-destructive">
                    {inputError}
                  </p>
                )}
              </form>
              {validCode && <CodeResult key={validCode} code={validCode} registries={registries} />}
            </TabsContent>
            <TabsContent value="pdf">
              <FileCheck registries={registries} expectedCode={validCode ?? undefined} />
            </TabsContent>
          </Tabs>
        )}

        <p className="mt-10 text-center text-xs text-muted-foreground">
          This check confirms a certificate’s registration and revocation status. Recipient names,
          programme details and expiry dates are held privately by the issuing institution.
        </p>
      </main>
    </div>
  );
}
