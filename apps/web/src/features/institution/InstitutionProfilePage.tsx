import { SiteHeader } from '@/components/layout/SiteHeader';
import {
  explorerAddressUrl,
  explorerTxUrl,
  type PublicInstitutionLookup,
  type PublicInstitutionProfile,
  type PublicInstitutionStanding,
} from '@certichain/shared';
import { useQuery } from '@tanstack/react-query';
import { Building2, ExternalLink, Search } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router';
import { HashValue } from '@/components/controls';
import { DetailItem, Panel } from '@/components/page';
import { Pill } from '@/components/status';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { api, isApiError } from '@/lib/api';
import { formatDate } from '@/lib/format';

const STANDING: Record<
  PublicInstitutionStanding,
  { label: string; tone: 'teal' | 'amber' | 'red' | 'neutral'; text: string }
> = {
  VERIFIED: {
    label: 'Verified institution',
    tone: 'teal',
    text: 'Approved by the CertiChain platform to issue certificates.',
  },
  PENDING: {
    label: 'Verification pending',
    tone: 'amber',
    text: 'This institution has not been approved by the platform yet.',
  },
  SUSPENDED: {
    label: 'Suspended',
    tone: 'red',
    text: 'This institution is suspended and cannot issue new certificates.',
  },
  DEMO: {
    label: 'Unverified demo',
    tone: 'red',
    text: 'A sandbox institution with test data. It is not a real or verified institution.',
  },
};

function useProfile(slug: string) {
  return useQuery({
    queryKey: ['public-institution', slug],
    queryFn: ({ signal }) =>
      api.get<PublicInstitutionProfile>(
        `/api/public/institutions/${encodeURIComponent(slug)}`,
        undefined,
        signal,
      ),
    retry: false,
    refetchOnWindowFocus: false,
    // Standing can change at any time: never show an earlier visit's answer
    staleTime: 0,
    gcTime: 0,
  });
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <SiteHeader />
      <main className="mx-auto grid w-full max-w-4xl flex-1 content-start gap-6 px-4 py-8 sm:py-12">
        {children}
      </main>
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: number; hint: string }) {
  return (
    <div className="rounded-lg border bg-card p-4">
      <div className="text-2xl font-semibold tabular-nums">{value}</div>
      <div className="text-sm font-medium">{label}</div>
      <div className="mt-0.5 text-xs text-muted-foreground">{hint}</div>
    </div>
  );
}

function ScopedSearch({ slug, name }: { slug: string; name: string }) {
  const [input, setInput] = useState('');
  const [state, setState] = useState<
    | { kind: 'idle' }
    | { kind: 'busy' }
    | { kind: 'found'; code: string }
    | { kind: 'none' }
    | { kind: 'invalid' }
    | { kind: 'error' }
  >({ kind: 'idle' });

  async function submit(e: FormEvent) {
    e.preventDefault();
    const code = input.trim().toUpperCase();
    if (!/^CC-[2-9A-HJKMNP-Z]{4}(-[2-9A-HJKMNP-Z]{4}){3}$/.test(code)) {
      setState({ kind: 'invalid' });
      return;
    }
    setState({ kind: 'busy' });
    try {
      const res = await api.get<PublicInstitutionLookup>(
        `/api/public/institutions/${encodeURIComponent(slug)}/certificates`,
        { code },
      );
      setState(res.match ? { kind: 'found', code } : { kind: 'none' });
    } catch {
      setState({ kind: 'error' });
    }
  }

  return (
    <Panel
      title="Verify a certificate from this institution"
      description="Enter a certificate ID to check it was issued by this institution."
      bodyClassName="grid gap-3 p-5"
    >
      <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-2 sm:flex-row" noValidate>
        <Input
          aria-label="Certificate ID"
          placeholder="CC-XXXX-XXXX-XXXX-XXXX"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          className="font-mono"
          autoComplete="off"
        />
        <Button type="submit" disabled={state.kind === 'busy'}>
          <Search /> {state.kind === 'busy' ? 'Checking…' : 'Check'}
        </Button>
      </form>
      <div aria-live="polite" className="text-sm">
        {state.kind === 'invalid' && (
          <p className="text-destructive">
            That is not a valid certificate ID. It looks like CC-XXXX-XXXX-XXXX-XXXX.
          </p>
        )}
        {state.kind === 'none' && (
          <p>
            No certificate with this ID was issued by {name}. It may belong to another institution
            or not exist.
          </p>
        )}
        {state.kind === 'error' && (
          <p className="text-destructive">Could not check right now. Please try again.</p>
        )}
        {state.kind === 'found' && (
          <p>
            This certificate was issued by {name}.{' '}
            <Link to={`/verify/${state.code}`} className="font-medium underline underline-offset-4">
              Verify it on the blockchain
            </Link>
          </p>
        )}
      </div>
    </Panel>
  );
}

export function InstitutionProfilePage() {
  const { slug = '' } = useParams();
  const query = useProfile(slug);

  if (query.isLoading) {
    return (
      <Shell>
        <Skeleton className="h-40 rounded-xl" aria-label="Loading" />
        <Skeleton className="h-32 rounded-xl" />
      </Shell>
    );
  }
  if (query.isError || !query.data) {
    const missing = isApiError(query.error) && query.error.status === 404;
    return (
      <Shell>
        <Panel bodyClassName="grid justify-items-start gap-3 p-6">
          <h1 className="text-lg font-semibold">
            {missing ? 'No public profile here' : 'Could not load this profile'}
          </h1>
          <p className="text-sm text-muted-foreground">
            {missing
              ? 'This institution has not published a public profile, or the address is wrong.'
              : 'Please check your connection and try again.'}
          </p>
          {!missing && (
            <Button variant="outline" onClick={() => void query.refetch()}>
              Retry
            </Button>
          )}
          <Link to="/verify" className="text-sm underline underline-offset-4">
            Verify a certificate instead
          </Link>
        </Panel>
      </Shell>
    );
  }

  const p = query.data;
  const standing = STANDING[p.standing];
  const chainId = p.registry?.chainId ?? null;

  return (
    <Shell>
      {p.demo && (
        <p
          role="alert"
          className="rounded-lg border border-destructive/25 bg-red-soft px-3 py-2 text-sm font-medium text-destructive"
        >
          Demo institution: unverified sandbox test data, not a real institution. Its certificates
          are not real credentials.
        </p>
      )}
      <section className="flex flex-col gap-4 rounded-xl border bg-card p-5 sm:flex-row sm:items-start sm:p-6">
        {p.hasLogo ? (
          <img
            src={`/api/public/institutions/${encodeURIComponent(p.slug)}/logo`}
            alt={`${p.name} logo`}
            className="size-20 shrink-0 rounded-lg border bg-white object-contain"
          />
        ) : (
          <div className="grid size-20 shrink-0 place-items-center rounded-lg border bg-muted/40">
            <Building2 className="size-8 text-muted-foreground" aria-hidden />
          </div>
        )}
        <div className="grid min-w-0 gap-2">
          <h1 className="text-2xl font-semibold break-words">{p.name}</h1>
          <div className="flex flex-wrap items-center gap-2">
            <Pill tone={standing.tone}>{standing.label}</Pill>
            <span className="text-sm text-muted-foreground">{standing.text}</span>
          </div>
          {p.description && (
            <p className="text-sm break-words whitespace-pre-line">{p.description}</p>
          )}
          {p.website && (
            <a
              href={p.website}
              target="_blank"
              rel="noreferrer noopener nofollow"
              className="inline-flex w-fit max-w-full items-center gap-1 text-sm break-all underline underline-offset-4"
            >
              {p.website} <ExternalLink className="size-3.5 shrink-0" aria-hidden />
            </a>
          )}
        </div>
      </section>

      <Panel
        title="Certificate records"
        description="Counted from CertiChain's database. These are records the institution created, not blockchain proof by themselves. Verify any single certificate on the blockchain below."
        bodyClassName="grid grid-cols-2 gap-3 p-5 sm:grid-cols-4"
      >
        <Stat label="Issued" value={p.records.issued} hint="Records created" />
        <Stat label="Anchored" value={p.records.anchored} hint="Written to the registry" />
        <Stat label="Active" value={p.records.active} hint="Not revoked or expired" />
        <Stat label="Revoked" value={p.records.revoked} hint="Withdrawn by the issuer" />
      </Panel>

      <Panel
        title="Blockchain registry"
        description={
          p.evidence === 'checked'
            ? 'Read from the registry just now.'
            : 'The registry could not be fully read right now, so items below that need it are shown as not confirmed.'
        }
        bodyClassName="p-5"
      >
        {p.registry ? (
          <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <DetailItem label="Network">
              {p.registry.network ?? 'Unknown network'} (chain ID {p.registry.chainId})
            </DetailItem>
            <DetailItem label="Registry address">
              <span className="inline-flex flex-wrap items-center gap-2">
                <HashValue value={p.registry.address} label="registry address" />
                {p.registry.explorerUrl && (
                  <a
                    href={p.registry.explorerUrl}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="text-xs underline underline-offset-4"
                  >
                    Explorer
                  </a>
                )}
              </span>
            </DetailItem>
            <DetailItem label="Issuer ID" className="sm:col-span-2">
              <HashValue value={p.registry.issuerId} label="issuer ID" short={false} />
            </DetailItem>
            <DetailItem label="Suspended on-chain" className="sm:col-span-2">
              {p.registry.suspendedOnChain === null
                ? 'Not confirmed (registry unreachable)'
                : p.registry.suspendedOnChain
                  ? 'Yes: the registry has suspended this issuer'
                  : 'No: the registry shows this issuer as active'}
            </DetailItem>
          </dl>
        ) : (
          <p className="text-sm text-muted-foreground">
            The registry for this institution is not reachable from this server right now.
          </p>
        )}
      </Panel>

      <Panel
        title="Authorised issuing wallets"
        description="Wallet addresses the platform recorded as authorised. Each is compared with the registry's own answer."
        bodyClassName="p-5"
      >
        {p.wallets.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No wallet-based issuing is published for this institution.
          </p>
        ) : (
          <ul className="grid gap-3">
            {p.wallets.map((w) => (
              <li key={w.address} className="grid gap-1.5 rounded-lg border p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <HashValue value={w.address} label="wallet address" />
                  <Pill
                    tone={w.onChain === true ? 'teal' : w.onChain === false ? 'red' : 'neutral'}
                  >
                    {w.onChain === true
                      ? 'Confirmed by the registry'
                      : w.onChain === false
                        ? 'Not authorised on-chain'
                        : 'Not confirmed'}
                  </Pill>
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  <span>Allowed: {w.permissions.join(', ').toLowerCase() || 'none'}</span>
                  {w.confirmedAt && <span>Recorded {formatDate(w.confirmedAt)}</span>}
                  {w.txHash && chainId !== null && explorerTxUrl(chainId, w.txHash) && (
                    <a
                      href={explorerTxUrl(chainId, w.txHash)!}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="underline underline-offset-4"
                    >
                      Authorisation transaction
                    </a>
                  )}
                  {chainId !== null && explorerAddressUrl(chainId, w.address) && (
                    <a
                      href={explorerAddressUrl(chainId, w.address)!}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="underline underline-offset-4"
                    >
                      Explorer
                    </a>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <ScopedSearch slug={p.slug} name={p.name} />
    </Shell>
  );
}
