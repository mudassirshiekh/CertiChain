import type { StudentCertificate, StudentCertificateState } from '@certichain/shared';
import { Award, SearchX } from 'lucide-react';
import { Link } from 'react-router';
import { FilterBar, Pagination, SearchInput } from '@/components/controls';
import { EmptyState, ErrorState, PageHeader } from '@/components/page';
import { Pill } from '@/components/status';
import { Skeleton } from '@/components/ui/skeleton';
import { formatDate } from '@/lib/format';
import { useUrlState } from '@/lib/useUrlState';
import { useStudentCertificates, useStudentSummary } from './api';

const STATES: Record<
  StudentCertificateState,
  { label: string; tone: 'teal' | 'red' | 'amber' | 'neutral' }
> = {
  active: { label: 'Active', tone: 'teal' },
  revoked: { label: 'Revoked', tone: 'red' },
  expired: { label: 'Expired', tone: 'amber' },
  pending: { label: 'Pending', tone: 'neutral' },
};

export const StateBadge = ({ state }: { state: StudentCertificateState }) => (
  <Pill tone={STATES[state].tone}>{STATES[state].label}</Pill>
);

function Stat({ label, value }: { label: string; value: number | undefined }) {
  return (
    <div className="rounded-xl border bg-card p-4">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-2xl font-semibold tabular-nums" data-testid={`stat-${label}`}>
        {value ?? '–'}
      </dd>
    </div>
  );
}

function Card({ c }: { c: StudentCertificate }) {
  return (
    <li>
      <Link
        to={`/student/certificates/${c.id}`}
        className="block rounded-xl border bg-card p-4 transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <p className="font-medium">{c.title}</p>
          <StateBadge state={c.state} />
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          {c.institution.name} · issued {formatDate(c.issueDate)}
        </p>
        <p className="mt-1 font-mono text-xs text-muted-foreground">{c.code}</p>
        {c.institution.demo && (
          <p className="mt-2 text-xs font-medium text-destructive">
            Demo record: test data, not a real credential
          </p>
        )}
      </Link>
    </li>
  );
}

export function StudentDashboardPage() {
  const { values, page, set, hasFilters, clear } = useUrlState([
    'search',
    'status',
    'institutionId',
  ]);
  const summary = useStudentSummary();
  const list = useStudentCertificates({
    search: values.search || undefined,
    status: (values.status || undefined) as StudentCertificateState | undefined,
    institutionId: values.institutionId || undefined,
    page,
  });
  const institutions = summary.data?.institutions ?? [];
  return (
    <div className="grid gap-6">
      <PageHeader
        title="My certificates"
        description="Credentials issued to you, with live status from the blockchain-backed registry."
      />
      {summary.isError ? (
        <ErrorState error={summary.error} onRetry={() => void summary.refetch()} />
      ) : (
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5" aria-label="Summary">
          <Stat label="Total" value={summary.data?.total} />
          <Stat label="Active" value={summary.data?.active} />
          <Stat label="Revoked" value={summary.data?.revoked} />
          <Stat label="Expired" value={summary.data?.expired} />
          <Stat label="Pending" value={summary.data?.pending} />
        </dl>
      )}
      <FilterBar>
        <SearchInput
          value={values.search}
          onChange={(v) => set({ search: v })}
          placeholder="Search title, institution or ID"
          label="Search certificates"
        />
        <select
          aria-label="Status"
          className="h-9 rounded-md border bg-background px-2 text-sm"
          value={values.status}
          onChange={(e) => set({ status: e.target.value })}
        >
          <option value="">All statuses</option>
          {Object.entries(STATES).map(([k, v]) => (
            <option key={k} value={k}>
              {v.label}
            </option>
          ))}
        </select>
        {institutions.length > 1 && (
          <select
            aria-label="Institution"
            className="h-9 rounded-md border bg-background px-2 text-sm"
            value={values.institutionId}
            onChange={(e) => set({ institutionId: e.target.value })}
          >
            <option value="">All institutions</option>
            {institutions.map((i) => (
              <option key={i.id} value={i.id}>
                {i.name}
              </option>
            ))}
          </select>
        )}
      </FilterBar>
      {list.isLoading ? (
        <Skeleton className="h-40 rounded-xl" aria-label="Loading certificates" />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : list.data && list.data.total === 0 ? (
        hasFilters ? (
          <EmptyState
            icon={SearchX}
            title="No certificates match"
            description="Try a different search or clear the filters."
            action={
              <button type="button" className="text-sm underline" onClick={clear}>
                Clear filters
              </button>
            }
          />
        ) : (
          <EmptyState
            icon={Award}
            title="No certificates yet"
            description="Open the claim link your institution sent you to add your certificates here. Certificate IDs and matching emails alone do not add anything."
          />
        )
      ) : (
        list.data && (
          <>
            <ul className="grid gap-3 sm:grid-cols-2" aria-label="Certificates">
              {list.data.data.map((c) => (
                <Card key={c.id} c={c} />
              ))}
            </ul>
            <Pagination
              page={page}
              pageSize={12}
              total={list.data.total}
              onPageChange={(p) => set({ page: p })}
              noun="certificates"
            />
          </>
        )
      )}
    </div>
  );
}
