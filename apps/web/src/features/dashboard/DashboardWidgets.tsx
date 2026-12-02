import type { HealthResponse } from '@certichain/shared';
import { getChain } from '@certichain/shared';
import { useQuery } from '@tanstack/react-query';
import {
  Award,
  Briefcase,
  FilePlus2,
  FileStack,
  Globe,
  LayoutTemplate,
  Medal,
  ShieldCheck,
  Activity,
  ArrowUpRight,
  type LucideIcon,
} from 'lucide-react';
import { Link } from 'react-router';
import {
  Area,
  AreaChart,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { EmptyState, ErrorState, Panel } from '@/components/page';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuth } from '@/features/auth/auth';
import { api } from '@/lib/api';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/utils';
import { last30, useAnalytics } from '../analytics/api';

interface Action {
  to: string;
  title: string;
  text: string;
  icon: LucideIcon;
  tone: string;
  show?: boolean;
}

/** Shortcuts into existing workflows. Only routes that exist, only what this user may open. */
export function QuickActions() {
  const { institution, isApproved } = useAuth();
  const profile = institution?.publicProfileEnabled
    ? `/institutions/${institution.slug}`
    : '/settings';
  const actions: Action[] = [
    {
      to: '/certificates/new',
      title: 'Issue certificate',
      text: 'Create and issue one certificate',
      icon: FilePlus2,
      tone: 'from-blue-500 to-indigo-500',
      show: isApproved,
    },
    {
      to: '/batches/new',
      title: 'Bulk upload',
      text: 'Issue many from a CSV file',
      icon: FileStack,
      tone: 'from-sky-500 to-cyan-400',
      show: isApproved,
    },
    {
      to: '/verify',
      title: 'Verify certificate',
      text: 'Check a certificate by ID or PDF',
      icon: ShieldCheck,
      tone: 'from-emerald-500 to-teal-400',
    },
    {
      to: '/templates',
      title: 'Certificate designer',
      text: 'Design and import templates',
      icon: LayoutTemplate,
      tone: 'from-violet-500 to-fuchsia-500',
    },
    {
      to: '/badges',
      title: 'Skill badges',
      text: 'Create and award badges',
      icon: Medal,
      tone: 'from-amber-500 to-orange-400',
    },
    {
      to: profile,
      title: 'Public profile',
      text: institution?.publicProfileEnabled
        ? 'Your public institution page'
        : 'Publish your institution page',
      icon: Globe,
      tone: 'from-cyan-500 to-blue-400',
    },
    {
      to: '/employers',
      title: 'Employer verification',
      text: 'Check many credentials at once',
      icon: Briefcase,
      tone: 'from-slate-500 to-slate-400',
    },
  ];
  return (
    <section aria-labelledby="qa-title">
      <div className="mb-3">
        <h2 id="qa-title" className="text-base font-semibold">
          Quick actions
        </h2>
        <p className="text-sm text-muted-foreground">
          Common tasks to issue, verify and manage credentials faster.
        </p>
      </div>
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {actions
          .filter((a) => a.show !== false)
          .map(({ to, title, text, icon: Icon, tone }) => (
            <li key={title}>
              <Link
                to={to}
                className="group flex h-full items-start gap-3 surface-card p-4 transition-all hover:-translate-y-0.5 hover:border-primary/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <span
                  className={cn(
                    'flex size-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br text-white shadow-sm',
                    tone,
                  )}
                >
                  <Icon className="size-5" aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium">{title}</span>
                  <span className="block text-xs text-muted-foreground">{text}</span>
                </span>
                <ArrowUpRight
                  className="size-4 shrink-0 text-muted-foreground transition-colors group-hover:text-primary"
                  aria-hidden
                />
              </Link>
            </li>
          ))}
      </ul>
    </section>
  );
}

const STATUS = [
  { key: 'active', label: 'Active', color: 'var(--chart-2)' },
  { key: 'pending', label: 'Anchoring', color: 'var(--chart-3)' },
  { key: 'revoked', label: 'Revoked', color: 'var(--chart-4)' },
  { key: 'expired', label: 'Expired', color: 'var(--chart-5)' },
] as const;

const tip = {
  contentStyle: {
    background: 'var(--popover)',
    color: 'var(--popover-foreground)',
    borderRadius: 8,
    border: '1px solid var(--border)',
    fontSize: 12,
  },
};

/** Real certificate status split (analytics totals, all time). */
export function StatusDonut() {
  const q = useAnalytics({});
  return (
    <Panel title="Certificate status" description="All certificates your institution issued">
      {q.isPending ? (
        <Skeleton className="h-52" />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : q.data.totals.total === 0 ? (
        <EmptyState icon={Award} title="No certificates yet" className="py-8" />
      ) : (
        <div className="flex flex-col items-center gap-4 sm:flex-row">
          <div
            className="relative size-40 shrink-0"
            role="img"
            aria-label={`Status: ${STATUS.map((s) => `${s.label} ${q.data.totals[s.key]}`).join(', ')}`}
          >
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={STATUS.map((s) => ({ name: s.label, value: q.data.totals[s.key] }))}
                  dataKey="value"
                  innerRadius={52}
                  outerRadius={72}
                  paddingAngle={2}
                  stroke="none"
                  animationDuration={500}
                >
                  {STATUS.map((s) => (
                    <Cell key={s.key} fill={s.color} />
                  ))}
                </Pie>
                <Tooltip {...tip} />
              </PieChart>
            </ResponsiveContainer>
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
              <span className="text-2xl font-semibold tabular">
                {formatNumber(q.data.totals.total)}
              </span>
              <span className="text-xs text-muted-foreground">Total</span>
            </div>
          </div>
          <ul className="grid flex-1 gap-2 self-stretch text-sm">
            {STATUS.map((s) => (
              <li key={s.key} className="flex items-center justify-between gap-3">
                <span className="flex items-center gap-2">
                  <span
                    className="size-2.5 rounded-full"
                    style={{ background: s.color }}
                    aria-hidden
                  />
                  {s.label}
                </span>
                <span className="text-muted-foreground tabular">
                  {formatNumber(q.data.totals[s.key])}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Panel>
  );
}

/** Verification checks of this institution's certificates, last 30 days (real analytics data). */
export function VerificationActivity() {
  const range = last30();
  const q = useAnalytics(range);
  return (
    <Panel
      title="Verification activity"
      description="Checks of your certificates, last 30 days"
      actions={
        <Link to="/analytics" className="text-xs text-muted-foreground hover:text-foreground">
          Analytics
        </Link>
      }
    >
      {q.isPending ? (
        <Skeleton className="h-44" />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : q.data.verification.total === 0 ? (
        <EmptyState
          icon={ShieldCheck}
          title="No verifications yet"
          description="Checks appear here when someone verifies one of your certificates."
          className="py-8"
        />
      ) : (
        <>
          <p className="text-3xl font-semibold tabular">
            {formatNumber(q.data.verification.total)}
          </p>
          <div
            className="mt-2 h-36"
            role="img"
            aria-label={`${q.data.verification.total} verifications in the last 30 days`}
          >
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart
                data={q.data.verification.daily}
                margin={{ top: 4, right: 4, left: -24, bottom: 0 }}
              >
                <defs>
                  <linearGradient id="vg" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0" stopColor="var(--chart-1)" stopOpacity={0.35} />
                    <stop offset="1" stopColor="var(--chart-1)" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <XAxis dataKey="period" hide />
                <YAxis
                  allowDecimals={false}
                  tickLine={false}
                  axisLine={false}
                  width={40}
                  tick={{ fill: 'var(--muted-foreground)', fontSize: 11 }}
                />
                <Tooltip {...tip} formatter={(v) => [v, 'verifications']} />
                <Area
                  dataKey="count"
                  type="monotone"
                  stroke="var(--chart-1)"
                  strokeWidth={2}
                  fill="url(#vg)"
                  animationDuration={500}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </>
      )}
    </Panel>
  );
}

/** Live health of the services this institution depends on (the public health endpoint). */
export function SystemStatus() {
  const q = useQuery({
    queryKey: ['health'],
    queryFn: ({ signal }) => api.get<HealthResponse>('/api/health', undefined, signal),
    refetchInterval: 60_000,
  });
  const h = q.data;
  const chain = h?.blockchain.chainId ? getChain(h.blockchain.chainId) : null;
  const rows: { label: string; ok: boolean | null; text: string }[] = [
    {
      label: 'Platform',
      ok: q.isError ? false : h ? h.status === 'ok' : null,
      text: q.isError
        ? 'Unreachable'
        : h
          ? h.status === 'ok'
            ? 'Operational'
            : 'Degraded'
          : 'Checking…',
    },
    {
      label: chain ? chain.name : 'Blockchain',
      ok: h ? (h.blockchain.enabled ? (h.blockchain.reachable ?? null) : false) : null,
      text: h
        ? !h.blockchain.enabled
          ? 'Not configured'
          : h.blockchain.reachable === false
            ? 'RPC unreachable'
            : h.blockchain.reachable
              ? 'Connected'
              : 'Unknown'
        : 'Checking…',
    },
  ];
  return (
    <Panel title="System status" description="Live service checks">
      <ul className="grid gap-2.5 text-sm">
        {rows.map((r) => (
          <li key={r.label} className="flex items-center justify-between gap-3">
            <span className="flex items-center gap-2">
              <Activity className="size-4 text-muted-foreground" aria-hidden />
              {r.label}
            </span>
            <span
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium',
                r.ok === true && 'bg-teal-soft text-teal-ink',
                r.ok === false && 'bg-red-soft text-red-ink',
                r.ok === null && 'bg-muted text-muted-foreground',
              )}
            >
              <span className="size-1.5 rounded-full bg-current" aria-hidden />
              {r.text}
            </span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
