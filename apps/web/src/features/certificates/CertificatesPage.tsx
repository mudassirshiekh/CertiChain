import { CERTIFICATE_STATUSES, type CertificateListQuery } from '@certichain/shared';
import { Award, Plus, SearchX } from 'lucide-react';
import { Link, useNavigate } from 'react-router';
import { FilterBar, Pagination, SearchInput } from '@/components/controls';
import { EmptyState, ErrorState, PageHeader, Panel, TableSkeleton } from '@/components/page';
import { CertificateStatusBadge } from '@/components/status';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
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
import { formatDate } from '@/lib/format';
import { useUrlState } from '@/lib/useUrlState';
import { useCertificates, type CertificateFilters } from './api';

const PAGE_SIZE = 20;
const STATUS_LABELS = {
  PENDING: 'Anchoring',
  ISSUED: 'Issued',
  FAILED: 'Anchoring failed',
  REVOKED: 'Revoked',
} as const;
const SORTS = {
  newest: { sort: 'createdAt', order: 'desc', label: 'Newest first' },
  oldest: { sort: 'createdAt', order: 'asc', label: 'Oldest first' },
  issued: { sort: 'issueDate', order: 'desc', label: 'Issue date' },
  expiry: { sort: 'expiryDate', order: 'asc', label: 'Expiry date' },
  name: { sort: 'recipientName', order: 'asc', label: 'Recipient A–Z' },
} as const satisfies Record<
  string,
  { sort: CertificateListQuery['sort']; order: 'asc' | 'desc'; label: string }
>;

/** Issue button that explains itself when the institution can't issue yet. */
export function IssueButton() {
  const { isApproved } = useAuth();
  const button = (
    <Button asChild={isApproved} disabled={!isApproved}>
      {isApproved ? (
        <Link to="/certificates/new">
          <Plus /> Issue certificate
        </Link>
      ) : (
        <span>
          <Plus /> Issue certificate
        </span>
      )}
    </Button>
  );
  if (isApproved) return button;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0}>{button}</span>
      </TooltipTrigger>
      <TooltipContent>Available once your institution is approved</TooltipContent>
    </Tooltip>
  );
}

export function CertificatesPage() {
  const navigate = useNavigate();
  const { values, page, set, hasFilters, clear } = useUrlState([
    'search',
    'status',
    'expiry',
    'sort',
    'batchId',
    'recipientId',
  ] as const);
  const sortKey = (values.sort in SORTS ? values.sort : 'newest') as keyof typeof SORTS;
  const filters: CertificateFilters = {
    page,
    pageSize: PAGE_SIZE,
    search: values.search || undefined,
    status: (values.status || undefined) as CertificateFilters['status'],
    expiry: (values.expiry || undefined) as CertificateFilters['expiry'],
    batchId: values.batchId || undefined,
    recipientId: values.recipientId || undefined,
    sort: SORTS[sortKey].sort,
    order: SORTS[sortKey].order,
  };
  const query = useCertificates(filters);

  return (
    <>
      <PageHeader
        title="Certificates"
        description="Every certificate your institution has issued, with its blockchain status."
        actions={<IssueButton />}
      />
      <Panel bodyClassName="p-0">
        <FilterBar>
          <SearchInput
            value={values.search}
            onChange={(search) => set({ search })}
            placeholder="Search name, email, title or ID"
            className="sm:w-72"
          />
          <Select value={values.status || 'all'} onValueChange={(status) => set({ status })}>
            <SelectTrigger className="sm:w-40" aria-label="Status">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All statuses</SelectItem>
              {CERTIFICATE_STATUSES.map((s) => (
                <SelectItem key={s} value={s}>
                  {STATUS_LABELS[s]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={values.expiry || 'all'} onValueChange={(expiry) => set({ expiry })}>
            <SelectTrigger className="sm:w-40" aria-label="Expiry">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Any expiry</SelectItem>
              <SelectItem value="EXPIRING_SOON">Expiring in 30 days</SelectItem>
              <SelectItem value="EXPIRED">Expired</SelectItem>
              <SelectItem value="NOT_EXPIRED">Not expired</SelectItem>
              <SelectItem value="NO_EXPIRY">No expiry date</SelectItem>
            </SelectContent>
          </Select>
          <Select
            value={sortKey}
            onValueChange={(sort) => set({ sort: sort === 'newest' ? null : sort })}
          >
            <SelectTrigger className="sm:ml-auto sm:w-40" aria-label="Sort by">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(SORTS).map(([key, s]) => (
                <SelectItem key={key} value={key}>
                  {s.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FilterBar>

        {query.isLoading ? (
          <TableSkeleton columns={4} />
        ) : query.isError ? (
          <ErrorState error={query.error} onRetry={() => query.refetch()} />
        ) : query.data && query.data.total === 0 ? (
          hasFilters ? (
            <EmptyState
              icon={SearchX}
              title="No certificates match these filters"
              action={
                <Button variant="outline" onClick={clear}>
                  Clear filters
                </Button>
              }
            />
          ) : (
            <EmptyState
              icon={Award}
              title="No certificates yet"
              description="Issue a single certificate or upload a CSV to issue many at once."
              action={<IssueButton />}
            />
          )
        ) : (
          query.data && (
            <>
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead className="pl-5">Recipient</TableHead>
                      <TableHead className="hidden md:table-cell">Certificate ID</TableHead>
                      <TableHead className="hidden sm:table-cell">Issued</TableHead>
                      <TableHead className="hidden lg:table-cell">Expires</TableHead>
                      <TableHead className="pr-5 text-right">Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody
                    className={query.isFetching ? 'opacity-70 transition-opacity' : undefined}
                  >
                    {query.data.data.map((c) => (
                      <TableRow
                        key={c.id}
                        className="cursor-pointer"
                        onClick={() => navigate(`/certificates/${c.id}`)}
                      >
                        <TableCell className="max-w-0 py-3 pl-5 sm:max-w-xs">
                          <Link
                            to={`/certificates/${c.id}`}
                            className="block truncate font-medium text-foreground focus-visible:underline focus-visible:outline-none"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {c.recipientName}
                          </Link>
                          <span className="block truncate text-xs text-muted-foreground">
                            {c.title}
                          </span>
                        </TableCell>
                        <TableCell className="hidden font-mono text-xs text-muted-foreground md:table-cell">
                          {c.code}
                        </TableCell>
                        <TableCell className="hidden text-muted-foreground tabular sm:table-cell">
                          {formatDate(c.issueDate)}
                        </TableCell>
                        <TableCell className="hidden text-muted-foreground tabular lg:table-cell">
                          {c.expiryDate ? (
                            <span
                              className={c.expiringSoon ? 'text-[oklch(0.5_0.12_65)]' : undefined}
                            >
                              {formatDate(c.expiryDate)}
                            </span>
                          ) : (
                            '—'
                          )}
                        </TableCell>
                        <TableCell className="pr-5 text-right">
                          <CertificateStatusBadge status={c.status} expired={c.expired} />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <Pagination
                page={page}
                pageSize={PAGE_SIZE}
                total={query.data.total}
                onPageChange={(p) => set({ page: p })}
                noun="certificates"
              />
            </>
          )
        )}
      </Panel>
    </>
  );
}
