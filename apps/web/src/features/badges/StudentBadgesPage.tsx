import type { StudentBadge } from '@certichain/shared';
import { Award, Download, ExternalLink, Share2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { CopyButton } from '@/components/controls';
import { EmptyState, ErrorState, PageHeader, Panel } from '@/components/page';
import { Pill } from '@/components/status';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { errorMessage } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { linkedinShareUrl, linkProblem } from '../share/lib';
import { BadgeArt } from './BadgeArt';
import { badgeUrl, downloadBadgePng, STATE_PILL } from './badgeShare';
import { useShareConsent, useStudentBadges } from './api';

function Card({ b }: { b: StudentBadge }) {
  const consent = useShareConsent();
  const [busy, setBusy] = useState(false);
  const url = badgeUrl(b.verifyId);
  const [stateTone, label] = STATE_PILL[b.state];
  const verified = b.institution.verified === true && !b.demo;
  const tone = b.state === 'active' && !verified ? 'amber' : stateTone;
  const problem = linkProblem(url);

  return (
    <li className="grid grid-cols-1 content-start gap-3 rounded-xl border bg-card p-4">
      <div className="flex items-start gap-4">
        <BadgeArt design={b} size={96} title={b.name} />
        <div className="min-w-0">
          <h2 className="text-base font-semibold">{b.name}</h2>
          <p className="text-xs text-muted-foreground">
            {b.category} · {b.institution.name}
          </p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            <Pill tone={tone}>{label}</Pill>
            {b.demo && <Pill tone="amber">Demo</Pill>}
            {!b.demo && !verified && <Pill tone="amber">Issuer not verified</Pill>}
          </div>
        </div>
      </div>
      {b.demo && (
        <p
          role="note"
          className="rounded-md border border-amber-ink/30 bg-amber-soft p-2 text-xs text-amber-ink"
        >
          Demo badge: test data from an unverified sandbox institution. It cannot be promoted.
        </p>
      )}
      {b.stateReason && <p className="text-sm text-destructive">{b.stateReason}</p>}
      <p className="text-sm text-muted-foreground">{b.description}</p>
      <details className="text-sm">
        <summary className="cursor-pointer font-medium">Criteria and details</summary>
        <p className="mt-2 whitespace-pre-line text-muted-foreground">{b.criteria}</p>
        <p className="mt-2 text-xs text-muted-foreground">
          Awarded {formatDate(b.awardedAt)}
          {b.expiresAt && ` · expires ${formatDate(b.expiresAt)}`}
        </p>
        {b.linkedCertificate ? (
          <p className="mt-1 text-xs text-muted-foreground">
            Backed by certificate{' '}
            <Link className="underline" to={`/verify/${b.linkedCertificate.code}`}>
              {b.linkedCertificate.code}
            </Link>
            {b.linkedCertificate.anchored
              ? ' (recorded on a blockchain)'
              : ' (not yet on a blockchain)'}
            .
          </p>
        ) : (
          <p className="mt-1 text-xs text-muted-foreground">
            No certificate is linked to this badge.
          </p>
        )}
        <p className="mt-1 text-xs text-muted-foreground">{b.badgeEvidence.note}</p>
      </details>
      <div className="flex flex-wrap items-center gap-2">
        <Button asChild size="sm" variant="outline">
          <Link to={`/badges/${b.verifyId}`}>
            <ExternalLink /> Public page
          </Link>
        </Button>
        <CopyButton value={url} label="Copy verification link" />
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await downloadBadgePng(b);
            } catch (e) {
              toast.error(errorMessage(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          <Download /> {busy ? 'Preparing…' : 'Download PNG'}
        </Button>
      </div>
      {!b.demo && b.institution.verified === true && b.state === 'active' ? (
        <fieldset className="grid grid-cols-1 gap-2 rounded-lg border bg-muted/30 p-3">
          <legend className="px-1 text-xs font-medium">Share on social media</legend>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={b.shareConsent}
              disabled={consent.isPending}
              onChange={(e) =>
                consent.mutate(
                  { id: b.id, consent: e.target.checked },
                  { onError: (err) => toast.error(errorMessage(err)) },
                )
              }
            />
            <span>
              I agree to promote this badge publicly. Anyone with the link can see the badge, my
              first name and last initial, and the issuing institution.
            </span>
          </label>
          {b.canShare && (
            <div className="flex flex-wrap items-center gap-2">
              <Button asChild size="sm">
                <a href={linkedinShareUrl(url)} target="_blank" rel="noopener noreferrer">
                  <Share2 /> Share on LinkedIn
                </a>
              </Button>
              {problem && <span className="text-xs text-amber-ink">{problem}</span>}
            </div>
          )}
        </fieldset>
      ) : (
        !b.demo && (
          <p className="text-xs text-muted-foreground">
            Only an active badge from a verified institution can be promoted. The link above still
            shows its true status.
          </p>
        )
      )}
    </li>
  );
}

export function StudentBadgesPage() {
  const q = useStudentBadges();
  return (
    <div>
      <PageHeader
        title="My badges"
        description="Skill badges your institutions awarded you. Each has its own public verification page."
      />
      {q.isPending ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2" aria-busy="true">
          <Skeleton className="h-64" />
          <Skeleton className="h-64" />
        </div>
      ) : q.isError ? (
        <Panel>
          <ErrorState error={q.error} onRetry={() => void q.refetch()} />
        </Panel>
      ) : q.data.length === 0 ? (
        <Panel>
          <EmptyState
            icon={Award}
            title="No badges yet"
            description="Badges appear here after an institution awards one to a certificate you have claimed."
          />
        </Panel>
      ) : (
        <ul className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {q.data.map((b) => (
            <Card key={b.id} b={b} />
          ))}
        </ul>
      )}
    </div>
  );
}
