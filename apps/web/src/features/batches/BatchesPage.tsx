import { ArrowLeft, FileStack, Upload } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router';
import { Pagination } from '@/components/controls';
import {
  DetailItem,
  EmptyState,
  ErrorState,
  PageHeader,
  Panel,
  TableSkeleton,
} from '@/components/page';
import { BatchStatusBadge } from '@/components/status';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useAuth } from '@/features/auth/auth';
import { formatDateTime, formatNumber } from '@/lib/format';
import { useUrlState } from '@/lib/useUrlState';
import { useBatch, useBatches } from './api';
import { ConfirmBatchPanel, RowErrorsTable } from './BatchReview';

function NewBatchButton() {
  const { isApproved } = useAuth();
  if (isApproved) {
    return (
      <Button asChild>
        <Link to="/batches/new">
          <Upload /> Upload CSV
        </Link>
      </Button>
    );
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0}>
          <Button disabled>
            <Upload /> Upload CSV
          </Button>
        </span>
      </TooltipTrigger>
      <TooltipContent>Available once your institution is approved</TooltipContent>
    </Tooltip>
  );
}

export function BatchesPage() {
  const navigate = useNavigate();
  const { page, set } = useUrlState([] as const);
  const query = useBatches(page);

  return (
    <>
      <PageHeader
        title="Bulk issuance"
        description="Issue many certificates at once from a CSV file."
        actions={<NewBatchButton />}
      />
      <Panel bodyClassName="p-0">
        {query.isLoading ? (
          <TableSkeleton columns={4} />
        ) : query.isError ? (
          <ErrorState error={query.error} onRetry={() => query.refetch()} />
        ) : !query.data?.total ? (
          <EmptyState
            icon={FileStack}
            title="No uploads yet"
            description="Download the CSV template, fill in one row per certificate, then upload it here."
            action={<NewBatchButton />}
          />
        ) : (
          <>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="pl-5">File</TableHead>
                    <TableHead className="hidden text-right sm:table-cell">Rows</TableHead>
                    <TableHead className="hidden text-right md:table-cell">Issued</TableHead>
                    <TableHead className="hidden lg:table-cell">Uploaded</TableHead>
                    <TableHead className="pr-5 text-right">Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {query.data.data.map((b) => (
                    <TableRow
                      key={b.id}
                      className="cursor-pointer"
                      onClick={() => navigate(`/batches/${b.id}`)}
                    >
                      <TableCell className="max-w-0 py-3 pl-5 sm:max-w-xs">
                        <Link
                          to={`/batches/${b.id}`}
                          onClick={(e) => e.stopPropagation()}
                          className="block truncate font-medium"
                        >
                          {b.fileName}
                        </Link>
                        <span className="block truncate text-xs text-muted-foreground">
                          {b.template.name} · {b.createdBy.name}
                        </span>
                      </TableCell>
                      <TableCell className="hidden text-right tabular sm:table-cell">
                        {formatNumber(b.totalRows)}
                      </TableCell>
                      <TableCell className="hidden text-right tabular md:table-cell">
                        {formatNumber(b.successCount)}
                      </TableCell>
                      <TableCell className="hidden text-muted-foreground lg:table-cell">
                        {formatDateTime(b.createdAt)}
                      </TableCell>
                      <TableCell className="pr-5 text-right">
                        <BatchStatusBadge status={b.status} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <Pagination
              page={page}
              pageSize={20}
              total={query.data.total}
              onPageChange={(p) => set({ page: p })}
              noun="uploads"
            />
          </>
        )}
      </Panel>
    </>
  );
}

function Stat({ label, value, tone }: { label: string; value: number; tone?: string }) {
  return (
    <div className="rounded-lg border px-4 py-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={`mt-1 text-xl font-semibold tabular ${tone ?? ''}`}>{formatNumber(value)}</p>
    </div>
  );
}

export function BatchDetailPage() {
  const { id = '' } = useParams();
  const { isApproved } = useAuth();
  const query = useBatch(id);

  if (query.isLoading) return <Skeleton className="h-72" aria-busy="true" />;
  if (query.isError || !query.data)
    return (
      <ErrorState
        error={query.error}
        onRetry={() => query.refetch()}
        title="Could not load this upload"
      />
    );

  const b = query.data;
  const c = b.certificates;
  const created = c.PENDING + c.ISSUED + c.FAILED + c.REVOKED;
  const done = c.ISSUED + c.FAILED + c.REVOKED;
  const percent = created ? Math.round((done / created) * 100) : 0;

  return (
    <>
      <PageHeader
        eyebrow={
          <Link to="/batches" className="inline-flex items-center gap-1 hover:text-foreground">
            <ArrowLeft className="size-3.5" /> Bulk issuance
          </Link>
        }
        title={
          <span className="flex flex-wrap items-center gap-3 break-all">
            {b.fileName}
            <BatchStatusBadge status={b.status} />
          </span>
        }
        description={`Uploaded ${formatDateTime(b.createdAt)} by ${b.createdBy.name} · ${b.template.name} template`}
        actions={
          created > 0 && (
            <Button asChild variant="outline">
              <Link to={`/certificates?batchId=${b.id}`}>View certificates</Link>
            </Button>
          )
        }
      />
      <div className="grid gap-6">
        {b.status === 'VALIDATED' ? (
          isApproved ? (
            <ConfirmBatchPanel batch={b} />
          ) : null
        ) : (
          <Panel
            title="Progress"
            description={
              b.status === 'PROCESSING'
                ? 'Updates automatically while certificates are generated and anchored.'
                : undefined
            }
          >
            <div className="grid gap-5">
              <div>
                <div className="mb-2 flex items-baseline justify-between text-sm">
                  <span>
                    {formatNumber(done)} of {formatNumber(created)} certificates finished
                  </span>
                  <span className="text-muted-foreground tabular">{percent}%</span>
                </div>
                <Progress value={percent} aria-label="Batch progress" />
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Stat label="Issued" value={c.ISSUED} tone="text-[oklch(0.45_0.09_185)]" />
                <Stat label="In progress" value={c.PENDING} />
                <Stat
                  label="Failed"
                  value={c.FAILED}
                  tone={c.FAILED ? 'text-destructive' : undefined}
                />
                <Stat label="Revoked" value={c.REVOKED} />
              </div>
              {c.FAILED > 0 && (
                <p className="text-sm text-muted-foreground">
                  Some certificates could not be anchored.{' '}
                  <Link
                    to={`/certificates?batchId=${b.id}&status=FAILED`}
                    className="text-foreground underline-offset-4 hover:underline"
                  >
                    Review failed certificates
                  </Link>{' '}
                  to retry them.
                </p>
              )}
            </div>
          </Panel>
        )}
        <Panel title="File summary">
          <dl className="grid grid-cols-2 gap-5 sm:grid-cols-4">
            <DetailItem label="Rows in file">{formatNumber(b.totalRows)}</DetailItem>
            <DetailItem label="Valid rows">{formatNumber(b.validRows)}</DetailItem>
            <DetailItem label="Rows with problems">{formatNumber(b.invalidCount)}</DetailItem>
            <DetailItem label="Template">{b.template.name}</DetailItem>
          </dl>
        </Panel>
        <RowErrorsTable errors={b.errors} />
      </div>
    </>
  );
}
