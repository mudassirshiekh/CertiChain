import { SiteHeader } from '@/components/layout/SiteHeader';
import { Award, ExternalLink, ShieldAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { toast } from 'sonner';
import { CopyButton, HashValue } from '@/components/controls';
import { DetailItem, ErrorState, Panel } from '@/components/page';
import { Pill } from '@/components/status';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { isApiError } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { qrDataUrl, saveBlob } from '../share/card';
import { BadgeArt } from './BadgeArt';
import { renderBadgePng } from './badgeCard';
import { usePublicBadge } from './api';

const STATE = {
  active: ['teal', 'Active'],
  expired: ['neutral', 'Expired'],
  revoked: ['red', 'Revoked'],
} as const;

/** Public badge verification: no sign-in, recipient shown masked, off-chain vs linked evidence kept apart. */
export function PublicBadgePage() {
  const { code = '' } = useParams();
  const q = usePublicBadge(code.toUpperCase());
  const url = `${window.location.origin}/badges/${code.toUpperCase()}`;
  const [qr, setQr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    void qrDataUrl(url, 280).then((d) => live && setQr(d));
    return () => {
      live = false;
    };
  }, [url]);

  // After a failed check nothing earlier is shown as current
  const b = q.isError ? undefined : q.data;
  const verified = b?.institution.verified === true && !b.demo;
  return (
    <div className="min-h-dvh bg-background">
      <SiteHeader />
      <main className="mx-auto grid max-w-3xl grid-cols-1 gap-5 px-4 py-8">
        {q.isPending && <Skeleton className="h-72" aria-label="Loading badge" />}
        {q.isError && (
          <Panel>
            <ErrorState
              error={q.error}
              title={
                isApiError(q.error) && q.error.status === 404
                  ? 'Badge not found'
                  : 'Could not load this badge'
              }
              onRetry={
                isApiError(q.error) && q.error.status === 404 ? undefined : () => void q.refetch()
              }
            />
            <p className="px-6 pb-6 text-center text-xs text-muted-foreground">
              Check the ID. A badge ID looks like BG-XXXX-XXXX-XXXX-XXXX.
            </p>
          </Panel>
        )}
        {b && (
          <>
            {b.demo && (
              <div
                role="alert"
                className="flex gap-2 rounded-lg border border-amber-ink/30 bg-amber-soft p-3 text-sm text-amber-ink"
              >
                <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                <span>
                  <strong>Demo badge.</strong> Test data from an unverified sandbox institution, not
                  a real credential.
                </span>
              </div>
            )}
            {!verified && !b.demo && (
              <div
                role="alert"
                className="rounded-lg border border-amber-ink/30 bg-amber-soft p-3 text-sm text-amber-ink"
              >
                <strong>Issuer not verified.</strong> The institution is not currently confirmed as
                verified. Do not treat this badge as a genuine credential.
              </div>
            )}
            {b.state !== 'active' && (
              <div
                role="alert"
                className="rounded-lg border border-red-ink/30 bg-red-soft p-3 text-sm text-red-ink"
              >
                <strong>This badge is {b.state}.</strong> {b.stateReason}
              </div>
            )}
            <Panel>
              <div className="flex flex-col items-center gap-4 text-center sm:flex-row sm:items-start sm:text-left">
                <div className={b.state === 'active' ? '' : 'opacity-40 grayscale'}>
                  <BadgeArt design={b} size={176} title={b.name} />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center justify-center gap-2 sm:justify-start">
                    <Pill tone={b.state === 'active' && !verified ? 'amber' : STATE[b.state][0]}>
                      {b.state === 'active' && !verified
                        ? b.demo
                          ? 'Demo, not genuine'
                          : 'Issuer not verified'
                        : STATE[b.state][1]}
                    </Pill>
                    <span className="text-xs text-muted-foreground">{b.category}</span>
                  </div>
                  <h1 className="mt-2 text-2xl font-semibold tracking-tight">{b.name}</h1>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Awarded to <strong className="text-foreground">{b.recipientLabel}</strong> by{' '}
                    {b.institution.slug ? (
                      <Link className="underline" to={`/institutions/${b.institution.slug}`}>
                        {b.institution.name}
                      </Link>
                    ) : (
                      b.institution.name
                    )}
                  </p>
                  <p className="mt-3 text-sm">{b.description}</p>
                </div>
              </div>
            </Panel>
            <Panel title="Details">
              <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <DetailItem label="Verification ID">
                  {<HashValue value={b.verifyId} short={false} />}
                </DetailItem>
                <DetailItem label="Awarded">{formatDate(b.awardedAt)}</DetailItem>
                <DetailItem label="Expires">
                  {b.expiresAt ? formatDate(b.expiresAt) : 'Does not expire'}
                </DetailItem>
                <DetailItem label="Skill category">{b.category}</DetailItem>
              </dl>
              <h2 className="mt-5 text-sm font-semibold">Criteria</h2>
              <p className="mt-1 text-sm whitespace-pre-line text-muted-foreground">{b.criteria}</p>
            </Panel>
            <Panel
              title="What backs this badge"
              description="Two different kinds of record, kept apart"
            >
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="rounded-lg border p-3 text-sm">
                  <p className="font-medium">Badge record</p>
                  <p className="mt-1 text-muted-foreground">{b.badgeEvidence.note}</p>
                </div>
                <div className="rounded-lg border p-3 text-sm">
                  <p className="font-medium">Linked certificate</p>
                  {b.linkedCertificate ? (
                    <div className="mt-1 grid grid-cols-1 gap-1 text-muted-foreground">
                      <p>
                        {b.linkedCertificate.title} ·{' '}
                        <span className="font-mono text-xs">{b.linkedCertificate.code}</span>
                      </p>
                      <p>
                        {b.linkedCertificate.status === 'REVOKED'
                          ? 'The certificate was revoked.'
                          : b.linkedCertificate.anchored
                            ? 'Anchored on a blockchain by the issuer.'
                            : 'Not yet anchored on a blockchain.'}
                      </p>
                      <Button asChild size="sm" variant="outline" className="mt-1 w-fit">
                        <Link to={`/verify/${b.linkedCertificate.code}`}>
                          <ExternalLink /> Verify the certificate itself
                        </Link>
                      </Button>
                    </div>
                  ) : (
                    <p className="mt-1 text-muted-foreground">
                      No certificate is linked, so there is no blockchain evidence for this badge.
                    </p>
                  )}
                </div>
              </div>
            </Panel>
            <Panel title="Share and download">
              <div className="flex flex-wrap items-center gap-4">
                {qr && (
                  <img
                    src={qr}
                    alt={`QR code for ${b.verifyId}`}
                    className="size-32 rounded border bg-white p-1"
                  />
                )}
                <div className="grid grid-cols-1 gap-2">
                  <code className="text-xs break-all">{url}</code>
                  <div className="flex flex-wrap gap-2">
                    <CopyButton value={url} label="Copy link" />
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={async () => {
                        setBusy(true);
                        try {
                          saveBlob(
                            await renderBadgePng(b, url),
                            `certichain-badge-${b.verifyId}.png`,
                          );
                        } catch {
                          toast.error('Could not create the image in this browser.');
                        } finally {
                          setBusy(false);
                        }
                      }}
                    >
                      <Award /> {busy ? 'Preparing…' : 'Download PNG'}
                    </Button>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Promoting a badge on social media is done by its holder from their own wallet,
                    with their consent.
                  </p>
                </div>
              </div>
            </Panel>
          </>
        )}
      </main>
    </div>
  );
}
