import { SiteHeader } from '@/components/layout/SiteHeader';
import { CERTIFICATE_CODE_REGEX, certIdHash as certIdHashOf } from '@certichain/shared';
import { useQuery } from '@tanstack/react-query';
import { CircleHelp, FileX2, Lock, SearchCheck, ShieldAlert, ShieldX, Upload } from 'lucide-react';
import { useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { HashValue } from '@/components/controls';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  chainRegistries,
  chainSettings,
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
import { useSlow } from '@/lib/availability';
import { classify, authenticityText, useServerEvidence, type ServerEvidence } from './trust';
import { TestNetworkNotice } from './TestNetworkNotice';
import { RecordVerdict, ResultCard, SandboxNotice, TrustRows } from './VerdictCard';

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
 * right chain) and whether the issuer stands behind it. Without that answer every configured
 * registry is read, nothing is presented as genuine, and finding nothing is not a verdict.
 */
function CodeResult({ code, registries }: { code: string; registries: ChainSettings[] }) {
  const { evidence, retry } = useServerEvidence({ code });
  const slow = useSlow(evidence.kind === 'checking');
  if (evidence.kind === 'checking' && !slow)
    return <Skeleton className="h-40 rounded-xl" aria-label="Checking the blockchain" />;
  const answer = evidence.kind === 'confirmed' ? evidence.certificate : null;
  const named = answer ? settingsForRegistry(registries, answer.registry) : undefined;
  if (named === null) {
    return (
      <ResultCard
        tone="unknown"
        icon={<CircleHelp className="size-5 text-muted-foreground" />}
        title="This record is on a registry this site cannot read"
      >
        This certificate is recorded on a different blockchain registry than the ones this page is
        connected to, so it cannot be checked here. It is not being treated as valid or invalid.
        <TestNetworkNotice chainId={answer?.registry?.chainId} className="mt-3" />
        <SandboxNotice sandbox={answer?.demo ? 'server' : null} />
      </ResultCard>
    );
  }
  return (
    <div className="grid gap-4">
      <ServerBanner server={evidence} onRetry={() => void retry()} />
      <CodeLookup code={code} targets={named ? [named] : registries} server={evidence} />
      {answer?.institutionSlug && (
        <p className="text-sm text-muted-foreground">
          Issued by{' '}
          <Link
            to={`/institutions/${answer.institutionSlug}`}
            className="font-medium text-foreground underline underline-offset-4"
          >
            {answer.institutionName}
          </Link>{' '}
          · View institution profile
        </p>
      )}
      {answer && <SecurityAnalysisPanel code={code} />}
      {answer && <ProofToggle code={code} />}
    </div>
  );
}

/** Shown while authenticity cannot be established yet, with a way to ask again. */
function ServerBanner({ server, onRetry }: { server: ServerEvidence; onRetry: () => void }) {
  if (server.kind !== 'checking' && server.kind !== 'unavailable') return null;
  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/40 p-3 text-sm"
    >
      <p className="text-muted-foreground">
        {server.kind === 'checking'
          ? 'Waking the server to confirm the institution and certificate status. This can take up to a minute.'
          : `${
              server.reason === 'network'
                ? 'CertiChain’s server can’t be reached.'
                : server.reason === 'invalid'
                  ? 'CertiChain’s server sent an answer that could not be used.'
                  : 'CertiChain’s server is starting or unavailable.'
            } Only the blockchain can be read, so authenticity cannot be confirmed.`}
      </p>
      <Button type="button" size="sm" variant="outline" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}

/** Reads the ID from each target registry in turn. "Not found" only when every one answered. */
async function findById(targets: ChainSettings[], code: string, signal: AbortSignal) {
  let failure: unknown = null;
  for (const settings of targets) {
    try {
      const { record, certIdHash } = await lookupByCode(settings, code, signal);
      if (record) return { record, certIdHash, settings };
    } catch (err) {
      if (signal.aborted) throw err;
      failure =
        targets.length > 1
          ? new Error('Could not reach every blockchain network. Please try again.')
          : err;
    }
  }
  if (failure) throw failure;
  return null;
}

function CodeLookup({
  code,
  targets,
  server,
}: {
  code: string;
  targets: ChainSettings[];
  server: ServerEvidence;
}) {
  const query = useQuery({
    queryKey: ['verify', 'code', code, targets.map((t) => `${t.chainId}:${t.registryAddress}`)],
    queryFn: ({ signal }) => findById(targets, code, signal),
    retry: 1,
    // A revocation may have happened since the last look
    staleTime: 0,
    gcTime: 0,
  });
  const sandboxSeen = server.kind === 'unavailable' && server.demo ? 'server' : null;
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
        <SandboxNotice sandbox={sandboxSeen} />
      </ResultCard>
    );
  }
  const found = query.data;
  if (!found && (server.kind === 'checking' || server.kind === 'unavailable')) {
    return (
      <ResultCard
        tone="unknown"
        icon={<CircleHelp className="size-5 text-muted-foreground" />}
        title="Could not confirm this ID yet"
      >
        No record was found on the registries read, but CertiChain’s server has not said where this
        ID is registered. Wait for the server and try again before drawing a conclusion.
        <SandboxNotice sandbox={sandboxSeen} />
      </ResultCard>
    );
  }
  if (!found) {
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
  return (
    <RecordVerdict
      subject={{ kind: 'id', code }}
      record={found.record}
      settings={found.settings}
      server={server}
      classification={classify({
        record: found.record,
        idHash: found.certIdHash,
        foundOn: found.settings,
        primary: chainSettings() ?? undefined,
        server,
      })}
    />
  );
}

/** The result for a PDF whose fingerprint is on a registry; authenticity is asked of the server. */
function FileVerdict({
  name,
  hash,
  record,
  idHash,
  settings,
  expectedCode,
}: {
  name: string;
  hash: string;
  record: OnchainRecord;
  idHash: string | null;
  settings: ChainSettings;
  expectedCode?: string;
}) {
  const { evidence, retry } = useServerEvidence({ fileHash: hash });
  const classification = classify({
    record,
    idHash,
    foundOn: settings,
    primary: chainSettings() ?? undefined,
    server: evidence,
  });
  // The PDF is registered, but is it the certificate this page was opened for?
  const mismatch =
    !!expectedCode &&
    idHash !== null &&
    idHash.toLowerCase() !== certIdHashOf(expectedCode).toLowerCase();
  return (
    <>
      {evidence.kind === 'unavailable' && (
        <ServerBanner server={evidence} onRetry={() => void retry()} />
      )}
      {mismatch ? (
        <ResultCard
          tone="invalid"
          icon={<ShieldAlert className="size-5 text-destructive" />}
          title="This PDF belongs to a different certificate"
        >
          The file matches the blockchain record of another certificate, not{' '}
          <span className="font-mono text-foreground">{expectedCode}</span>.
          <TestNetworkNotice chainId={settings.chainId} className="mt-3" />
          <TrustRows
            integrity="The file matches a blockchain record, but not the one for this ID."
            authenticity={authenticityText(classification, evidence)}
          />
          <SandboxNotice sandbox={classification.sandbox} />
        </ResultCard>
      ) : (
        <RecordVerdict
          subject={{ kind: 'file', name }}
          record={record}
          settings={settings}
          server={evidence}
          classification={classification}
        />
      )}
    </>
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
      setState({
        kind: 'done',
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
        ) : (
          <FileVerdict
            key={state.hash}
            name={state.name}
            hash={state.hash}
            record={state.record}
            idHash={state.certIdHash}
            settings={state.settings}
            expectedCode={expectedCode}
          />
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
            Records are read directly from the public blockchain. Whether the issuer is genuine is
            confirmed with CertiChain’s server. Personal details are never stored on-chain.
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
