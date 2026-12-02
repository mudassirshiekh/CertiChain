import { useQueries, useQuery } from '@tanstack/react-query';
import { Activity, Award, ArrowRight } from 'lucide-react';
import { Link } from 'react-router';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { EmptyState, ErrorState, PageHeader, Panel } from '@/components/page';
import { CertificateStatusBadge } from '@/components/status';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuth } from '@/features/auth/auth';
import { api } from '@/lib/api';
import { formatDate, formatNumber, formatRelative } from '@/lib/format';
import type { AuditLog, Certificate, Paginated } from '@/lib/types';
import { useAuditLogs } from '../admin/api';
import { actionLabel, describeAudit } from '../activity/describe';
import { IssueButton } from '../certificates/CertificatesPage';
import { QuickActions, StatusDonut, SystemStatus, VerificationActivity } from './DashboardWidgets';

/** Total for a filtered list, using the real list endpoints (pageSize 1 → only the count matters). */
const countQuery = (path: string, query: Record<string, string>) => ({
  queryKey: ['dashboard', 'count', path, query],
  queryFn: async ({ signal }: { signal: AbortSignal }) =>
    (await api.get<Paginated<unknown>>(path, { ...query, pageSize: 1 }, signal)).total,
});

/** Last six calendar months (UTC), oldest first. */
function lastMonths(n = 6) {
  const now = new Date();
  return Array.from({ length: n }, (_, i) => {
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (n - 1 - i), 1));
    const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0));
    return {
      label: start.toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' }),
      longLabel: start.toLocaleDateString('en-GB', {
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC',
      }),
      from: start.toISOString().slice(0, 10),
      to: end.toISOString().slice(0, 10),
    };
  });
}

const TILES = [
  { key: 'total', label: 'Total certificates', query: {}, to: '/certificates' },
  {
    key: 'issued',
    label: 'Issued on-chain',
    query: { status: 'ISSUED' },
    to: '/certificates?status=ISSUED',
  },
  {
    key: 'pending',
    label: 'Anchoring',
    query: { status: 'PENDING' },
    to: '/certificates?status=PENDING',
  },
  {
    key: 'failed',
    label: 'Need attention',
    query: { status: 'FAILED' },
    to: '/certificates?status=FAILED',
  },
  {
    key: 'expiring',
    label: 'Expiring in 30 days',
    query: { expiry: 'EXPIRING_SOON' },
    to: '/certificates?expiry=EXPIRING_SOON',
  },
] as const;

function StatTiles() {
  const results = useQueries({
    queries: TILES.map((t) => countQuery('/api/certificates', t.query)),
  });
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
      {TILES.map((t, i) => {
        const r = results[i]!;
        return (
          <Link
            key={t.key}
            to={t.to}
            className="group surface-card px-4 py-3.5 transition-all hover:-translate-y-0.5 hover:border-primary/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <p className="text-xs text-muted-foreground">{t.label}</p>
            {r.isLoading ? (
              <Skeleton className="mt-2 h-7 w-12" />
            ) : r.isError ? (
              <p className="mt-1 text-sm text-destructive">Unavailable</p>
            ) : (
              <p
                className={`mt-1 text-2xl font-semibold tracking-tight tabular ${t.key === 'failed' && r.data ? 'text-destructive' : ''}`}
              >
                {formatNumber(r.data ?? 0)}
              </p>
            )}
          </Link>
        );
      })}
    </div>
  );
}

function MonthlyChart() {
  const months = lastMonths();
  const results = useQueries({
    queries: months.map((m) =>
      countQuery('/api/certificates', { issuedFrom: m.from, issuedTo: m.to }),
    ),
  });
  const loading = results.some((r) => r.isLoading);
  const failed = results.find((r) => r.isError);
  const data = months.map((m, i) => ({ ...m, count: results[i]?.data ?? 0 }));
  const total = data.reduce((sum, d) => sum + d.count, 0);

  return (
    <Panel title="Certificates by issue date" description="Last six months, all statuses">
      {loading ? (
        <Skeleton className="h-56" />
      ) : failed ? (
        <ErrorState error={failed.error} onRetry={() => results.forEach((r) => r.refetch())} />
      ) : total === 0 ? (
        <EmptyState icon={Award} title="Nothing issued in the last six months" className="py-10" />
      ) : (
        <>
          <div
            className="h-56"
            role="img"
            aria-label={`Bar chart of certificates per month: ${data.map((d) => `${d.longLabel} ${d.count}`).join(', ')}`}
          >
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={data}
                margin={{ top: 8, right: 4, left: -12, bottom: 0 }}
                barCategoryGap="32%"
              >
                <CartesianGrid vertical={false} stroke="var(--border)" />
                <XAxis
                  dataKey="label"
                  tickLine={false}
                  axisLine={false}
                  tick={{ fill: 'var(--muted-foreground)', fontSize: 12 }}
                />
                <YAxis
                  allowDecimals={false}
                  tickLine={false}
                  axisLine={false}
                  width={40}
                  tick={{ fill: 'var(--muted-foreground)', fontSize: 12 }}
                />
                <Tooltip
                  cursor={{ fill: 'var(--accent)', opacity: 0.6 }}
                  content={({ active, payload }) => {
                    const d = payload?.[0]?.payload as (typeof data)[number] | undefined;
                    if (!active || !d) return null;
                    return (
                      <div className="rounded-lg border bg-popover px-3 py-2 text-xs shadow-md">
                        <p className="text-muted-foreground">{d.longLabel}</p>
                        <p className="mt-0.5 font-medium text-foreground tabular">
                          {formatNumber(d.count)} certificates
                        </p>
                      </div>
                    );
                  }}
                />
                <Bar
                  dataKey="count"
                  fill="var(--chart-1)"
                  radius={[6, 6, 0, 0]}
                  maxBarSize={36}
                  animationDuration={500}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <table className="sr-only">
            <caption>Certificates per month</caption>
            <tbody>
              {data.map((d) => (
                <tr key={d.from}>
                  <th scope="row">{d.longLabel}</th>
                  <td>{d.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </Panel>
  );
}

function RecentCertificates() {
  const query = useQuery({
    queryKey: ['dashboard', 'recent'],
    queryFn: ({ signal }) =>
      api.get<Paginated<Certificate>>(
        '/api/certificates',
        { pageSize: 6, sort: 'createdAt', order: 'desc' },
        signal,
      ),
  });
  return (
    <Panel
      title="Recently issued"
      bodyClassName="p-0"
      actions={
        <Link
          to="/certificates"
          className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
        >
          View all <ArrowRight className="size-3" />
        </Link>
      }
    >
      {query.isLoading ? (
        <div className="grid gap-3 p-5">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-9" />
          ))}
        </div>
      ) : query.isError ? (
        <ErrorState error={query.error} onRetry={() => query.refetch()} />
      ) : !query.data?.data.length ? (
        <EmptyState
          icon={Award}
          title="No certificates yet"
          action={<IssueButton />}
          className="py-10"
        />
      ) : (
        <ul className="divide-y">
          {query.data.data.map((c) => (
            <li key={c.id}>
              <Link
                to={`/certificates/${c.id}`}
                className="flex items-center justify-between gap-4 px-5 py-3 hover:bg-muted/40"
              >
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{c.recipientName}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {c.title} · {formatDate(c.issueDate)}
                  </span>
                </span>
                <CertificateStatusBadge status={c.status} expired={c.expired} />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function RecentActivity() {
  const query = useAuditLogs({ page: 1 });
  const items: AuditLog[] = query.data?.data.slice(0, 8) ?? [];
  return (
    <Panel
      title="Recent activity"
      bodyClassName="p-0"
      actions={
        <Link
          to="/activity"
          className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
        >
          Activity log <ArrowRight className="size-3" />
        </Link>
      }
    >
      {query.isLoading ? (
        <div className="grid gap-3 p-5">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-8" />
          ))}
        </div>
      ) : query.isError ? (
        <ErrorState error={query.error} onRetry={() => query.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState icon={Activity} title="No activity yet" className="py-10" />
      ) : (
        <ol className="divide-y">
          {items.map((log) => {
            const detail = describeAudit(log);
            return (
              <li key={log.id} className="px-5 py-3">
                <p className="text-sm">
                  <span className="font-medium">{log.actor?.name ?? 'CertiChain'}</span>{' '}
                  <span className="text-muted-foreground">
                    {actionLabel(log.action).toLowerCase()}
                  </span>
                </p>
                <p className="mt-0.5 truncate text-xs text-muted-foreground">
                  {detail ? `${detail} · ` : ''}
                  <time dateTime={log.createdAt}>{formatRelative(log.createdAt)}</time>
                </p>
              </li>
            );
          })}
        </ol>
      )}
    </Panel>
  );
}

export function DashboardPage() {
  const { user, institution, isAdmin } = useAuth();
  const recipients = useQuery(countQuery('/api/recipients', {}));
  const firstName = user?.name.split(/\s+/)[0];

  return (
    <>
      <PageHeader
        title={`Welcome back${firstName ? `, ${firstName}` : ''}`}
        description={
          <>
            {institution?.name}
            {recipients.data !== undefined && <> · {formatNumber(recipients.data)} recipients</>}
          </>
        }
        actions={<IssueButton />}
      />
      <div className="grid grid-cols-1 gap-6">
        <StatTiles />
        <QuickActions />
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
          <MonthlyChart />
          <StatusDonut />
        </div>
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <RecentCertificates />
          {isAdmin ? <RecentActivity /> : <VerificationActivity />}
          {isAdmin ? <VerificationActivity /> : <SystemStatus />}
        </div>
        {isAdmin && <SystemStatus />}
      </div>
    </>
  );
}
