import { ArrowLeft, Download, ExternalLink } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { toast } from 'sonner';
import { CopyButton } from '@/components/controls';
import { DetailItem, ErrorState, PageHeader, Panel } from '@/components/page';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { SharePanel } from '@/features/share/SharePanel';
import { SecurityAnalysisPanel } from '@/features/analysis/SecurityAnalysis';
import { LifecycleTimeline } from '@/features/proof/LifecycleTimeline';
import { ProofExplorer } from '@/features/proof/ProofExplorer';
import { errorMessage } from '@/lib/api';
import { downloadFile } from '@/lib/download';
import { formatDate, formatDateTime } from '@/lib/format';
import { useStudentCertificate } from './api';
import { StateBadge } from './StudentDashboardPage';

/**
 * One of the student's own certificates. Live status comes from the API on every load (and every
 * 30 s); the blockchain proof, timeline and security analysis reuse the public services, which never
 * expose staff names or audit data.
 */
export function StudentCertificatePage() {
  const { id = '' } = useParams();
  const query = useStudentCertificate(id);
  const [downloading, setDownloading] = useState(false);
  const [showProof, setShowProof] = useState(false);

  if (query.isLoading) return <Skeleton className="h-64 rounded-xl" aria-label="Loading" />;
  if (query.isError || !query.data) {
    return (
      <ErrorState
        error={query.error}
        title="Certificate not found"
        onRetry={() => void query.refetch()}
      />
    );
  }
  const c = query.data;
  async function download() {
    setDownloading(true);
    try {
      await downloadFile(`/api/student/certificates/${c.id}/pdf`, `${c.code}.pdf`);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setDownloading(false);
    }
  }
  return (
    <div className="grid gap-6">
      <Link
        to="/student"
        className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" aria-hidden /> My certificates
      </Link>
      <PageHeader
        title={c.title}
        description={`${c.institution.name} · issued ${formatDate(c.issueDate)}`}
        actions={
          <Button onClick={() => void download()} disabled={!c.pdfReady || downloading}>
            <Download /> {downloading ? 'Preparing…' : 'Download PDF'}
          </Button>
        }
      />
      {c.institution.demo && (
        <p
          role="alert"
          className="rounded-lg border border-destructive/25 bg-red-soft px-3 py-2 text-sm font-medium text-destructive"
        >
          Demo record: issued by an unverified sandbox institution. This is test data, not a real
          credential.
        </p>
      )}
      {c.state === 'revoked' && (
        <p role="alert" className="rounded-lg border bg-red-soft px-3 py-2 text-sm">
          This certificate was revoked{c.revokedAt ? ` on ${formatDateTime(c.revokedAt)}` : ''} and
          is no longer valid.
        </p>
      )}
      {c.state === 'expired' && (
        <p role="alert" className="rounded-lg border bg-amber-soft px-3 py-2 text-sm">
          This certificate expired on {formatDate(c.expiryDate)}.
        </p>
      )}
      {c.state === 'pending' && (
        <p role="status" className="rounded-lg border bg-muted/40 px-3 py-2 text-sm">
          This certificate is still being registered on the blockchain.
        </p>
      )}
      <Panel title="Certificate" bodyClassName="p-5">
        <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <DetailItem label="Status">
            <StateBadge state={c.state} />
          </DetailItem>
          <DetailItem label="Certificate ID">
            <span className="inline-flex items-center gap-1 font-mono text-xs">
              {c.code} <CopyButton value={c.code} label="Copy certificate ID" />
            </span>
          </DetailItem>
          <DetailItem label="Institution">
            {c.institution.profileSlug ? (
              <Link
                to={`/institutions/${c.institution.profileSlug}`}
                className="underline underline-offset-4"
              >
                {c.institution.name}
              </Link>
            ) : (
              c.institution.name
            )}
          </DetailItem>
          <DetailItem label="Issue date">{formatDate(c.issueDate)}</DetailItem>
          {c.expiryDate && <DetailItem label="Expiry date">{formatDate(c.expiryDate)}</DetailItem>}
          {c.grade && <DetailItem label="Grade">{c.grade}</DetailItem>}
          {c.description && (
            <DetailItem label="Description" className="sm:col-span-2">
              {c.description}
            </DetailItem>
          )}
          <DetailItem label="Public verification link" className="sm:col-span-2">
            <span className="flex flex-wrap items-center gap-2">
              <code className="min-w-0 truncate font-mono text-xs">{c.verifyUrl}</code>
              <CopyButton value={c.verifyUrl} label="Copy verification link" />
              <Link
                to={`/verify/${c.code}`}
                className="inline-flex items-center gap-1 text-xs underline-offset-4 hover:underline"
              >
                Open <ExternalLink className="size-3" aria-hidden />
              </Link>
            </span>
          </DetailItem>
        </dl>
      </Panel>
      <SharePanel
        voice="student"
        cert={{
          code: c.code,
          title: c.title,
          institutionName: c.institution.name,
          issueDate: c.issueDate,
          expiryDate: c.expiryDate,
          state: c.state,
          demo: c.institution.demo,
          institutionVerified: c.institution.verified === true,
          testNetwork: c.testNetwork,
          verifyUrl: c.verifyUrl,
          recipientName: c.recipientName,
          grade: c.grade,
        }}
      />
      {c.anchored ? (
        <>
          <SecurityAnalysisPanel code={c.code} />
          <Panel
            title="Lifecycle timeline"
            description="Each recorded step; on-chain steps are checked against the blockchain."
            bodyClassName="p-5"
          >
            <LifecycleTimeline source={{ kind: 'public', code: c.code }} />
          </Panel>
          <Panel
            title="Blockchain Proof Explorer"
            description="Evidence read live from the registry."
            bodyClassName="p-5"
          >
            {showProof ? (
              <ProofExplorer source={{ kind: 'public', code: c.code }} />
            ) : (
              <Button variant="outline" size="sm" onClick={() => setShowProof(true)}>
                Show blockchain proof
              </Button>
            )}
          </Panel>
        </>
      ) : null}
    </div>
  );
}
