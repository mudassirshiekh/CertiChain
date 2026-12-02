import type { Analytics, AnalyticsQuery, CountPoint } from '@certichain/shared';
import { BarChart3, Database, Download, Link2 } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { toast } from 'sonner';
import { EmptyState, ErrorState, PageHeader, Panel } from '@/components/page';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { errorMessage } from '@/lib/api';
import { formatNumber } from '@/lib/format';
import { saveBlob } from '../share/card';
import { downloadAnalyticsCsv, formatNative, useAnalytics } from './api';

type Preset = '30' | '90' | '365' | 'all' | 'custom';
const PRESETS: [Preset, string][] = [
  ['30', 'Last 30 days'],
  ['90', 'Last 90 days'],
  ['365', 'Last 12 months'],
  ['all', 'All time'],
  ['custom', 'Custom'],
];

const day = (d: Date) => d.toISOString().slice(0, 10);
function rangeFor(p: Preset, from: string, to: string): AnalyticsQuery {
  if (p === 'all') return {};
  if (p === 'custom') return { ...(from && { from }), ...(to && { to }) };
  const end = new Date();
  return { from: day(new Date(end.getTime() - (Number(p) - 1) * 86_400_000)), to: day(end) };
}

function Tag({ kind }: { kind: 'database' | 'chain' }) {
  const Icon = kind === 'database' ? Database : Link2;
  return (
    <span className="inline-flex items-center gap-1 rounded-full border bg-muted/50 px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
      <Icon className="size-3" aria-hidden />
      {kind === 'database' ? 'Database records' : 'Recorded transaction receipts'}
    </span>
  );
}

function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="rounded-xl border bg-card p-4">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-semibold tracking-tight tabular-nums">{value}</p>
      {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

const axis = { fill: 'var(--muted-foreground)', fontSize: 12 };
const tooltip = {
  contentStyle: {
    background: 'var(--popover)',
    color: 'var(--popover-foreground)',
    borderRadius: 8,
    border: '1px solid var(--border)',
    fontSize: 12,
  },
  cursor: { fill: 'var(--muted)', opacity: 0.5 },
};

function Trend({ points, label, bar }: { points: CountPoint[]; label: string; bar?: boolean }) {
  const total = points.reduce((n, p) => n + p.count, 0);
  if (points.length === 0 || total === 0) {
    return (
      <p className="py-10 text-center text-sm text-muted-foreground">No {label} in this period.</p>
    );
  }
  const Chart = bar ? BarChart : AreaChart;
  return (
    <div
      className="h-56"
      role="img"
      aria-label={`${label}: ${total} in total across ${points.length} periods`}
    >
      <ResponsiveContainer width="100%" height="100%">
        <Chart data={points} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--border)" />
          <XAxis dataKey="period" tickLine={false} axisLine={false} tick={axis} minTickGap={24} />
          <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={40} tick={axis} />
          <Tooltip {...tooltip} formatter={(v) => [v, label]} />
          {bar ? (
            <Bar dataKey="count" fill="var(--chart-2)" radius={[4, 4, 0, 0]} maxBarSize={36} />
          ) : (
            <Area
              dataKey="count"
              type="monotone"
              stroke="var(--chart-2)"
              fill="var(--chart-2)"
              fillOpacity={0.15}
              strokeWidth={2}
            />
          )}
        </Chart>
      </ResponsiveContainer>
    </div>
  );
}

function Distribution({
  rows,
  empty,
}: {
  rows: { label: string; count: number }[];
  empty: string;
}) {
  if (rows.length === 0)
    return <p className="py-8 text-center text-sm text-muted-foreground">{empty}</p>;
  const total = rows.reduce((n, r) => n + r.count, 0);
  return (
    <ul className="grid grid-cols-1 gap-2.5" aria-label="Share of the total shown">
      {rows.map((r) => (
        <li key={r.label} className="grid grid-cols-1 gap-1">
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="min-w-0 truncate" title={r.label}>
              {r.label}
            </span>
            <span className="shrink-0 text-muted-foreground tabular-nums">
              {formatNumber(r.count)} · {Math.round((r.count / total) * 100)}%
            </span>
          </div>
          <div className="h-2 rounded-full bg-muted" aria-hidden>
            <div
              className="h-2 rounded-full bg-[var(--chart-2)]"
              style={{ width: `${Math.max((r.count / total) * 100, 2)}%` }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}

const METHOD_LABEL = { ID: 'Certificate ID', QR: 'QR code', UPLOAD: 'File upload' } as const;
const RESULT_LABEL: Record<string, string> = {
  VALID: 'Valid',
  EXPIRED: 'Expired',
  REVOKED: 'Revoked',
  TAMPERED: 'Tampered',
  NOT_FOUND: 'Not found',
  PENDING: 'Pending',
};

function Report({
  a,
  granularity,
  setGranularity,
}: {
  a: Analytics;
  granularity: 'daily' | 'monthly';
  setGranularity: (g: 'daily' | 'monthly') => void;
}) {
  const t = a.totals;
  const v = a.verification;
  const c = a.claims;
  const b = a.blockchain;
  const empty = t.total === 0 && v.total === 0;
  return (
    <div className="grid grid-cols-1 gap-6">
      {a.isDemo && (
        <div
          role="note"
          className="rounded-lg border border-amber-ink/30 bg-amber-soft p-3 text-sm text-amber-ink"
        >
          <strong>Demo institution.</strong> These figures describe sandbox test records, not real
          credentials.
        </div>
      )}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Stat label="Total issued" value={formatNumber(t.total)} />
        <Stat label="Anchored" value={formatNumber(t.anchored)} hint="Recorded on a blockchain" />
        <Stat label="Active" value={formatNumber(t.active)} />
        <Stat
          label="Pending"
          value={formatNumber(t.pending)}
          hint={t.failed ? `${t.failed} failed` : undefined}
        />
        <Stat label="Revoked" value={formatNumber(t.revoked)} />
        <Stat label="Expired" value={formatNumber(t.expired)} />
      </div>
      <p className="-mt-3 text-xs text-muted-foreground">{a.sources.database}</p>

      {empty && (
        <Panel>
          <EmptyState
            icon={BarChart3}
            title="Nothing to show for this period"
            description="Issue certificates or widen the date range to see trends here."
          />
        </Panel>
      )}

      <Panel
        title="Issuance trend"
        description="Certificates created per day or month"
        actions={
          <div className="flex gap-1" role="group" aria-label="Trend granularity">
            {(['daily', 'monthly'] as const).map((g) => (
              <Button
                key={g}
                size="sm"
                variant={granularity === g ? 'default' : 'outline'}
                aria-pressed={granularity === g}
                onClick={() => setGranularity(g)}
              >
                {g === 'daily' ? 'Daily' : 'Monthly'}
              </Button>
            ))}
          </div>
        }
      >
        <Trend
          points={a.issuance[granularity]}
          label="certificates"
          bar={granularity === 'monthly'}
        />
      </Panel>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Panel
          title="By course or programme"
          description="Certificate titles, top 10. Bars show each item’s share of the total."
        >
          <Distribution rows={a.byCourse} empty="No certificates in this period." />
        </Panel>
        <Panel
          title="By template"
          description="Which designs are used most. Bars show each item’s share of the total."
        >
          <Distribution rows={a.byTemplate} empty="No certificates in this period." />
        </Panel>
      </div>

      <Panel
        title="Verification activity"
        description="Public checks of your certificates"
        actions={<Tag kind="database" />}
      >
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
          <div className="grid grid-cols-1 content-start gap-4">
            <Stat label="Total verifications" value={formatNumber(v.total)} />
            <Distribution
              rows={(Object.keys(METHOD_LABEL) as (keyof typeof METHOD_LABEL)[]).map((k) => ({
                label: METHOD_LABEL[k],
                count: v.byMethod[k],
              }))}
              empty=""
            />
            {Object.keys(v.byResult).length > 0 && (
              <p className="text-xs text-muted-foreground">
                Results:{' '}
                {Object.entries(v.byResult)
                  .map(
                    ([k, n]) => `${RESULT_LABEL[k] ?? k}${a.isDemo ? ' (demo record)' : ''} ${n}`,
                  )
                  .join(' · ')}
              </p>
            )}
          </div>
          <Trend points={v.daily} label="verifications" />
        </div>
        {a.isDemo && (
          <p className="mt-3 text-xs text-amber-ink">
            Demo institution: a “valid” result only means the test record matched the sandbox
            registry. It is not a real credential.
          </p>
        )}
        <p className="mt-3 text-xs text-muted-foreground">{v.note}</p>
      </Panel>

      <Panel
        title="Student claims"
        description="Recipients who linked a certificate to their wallet"
        actions={<Tag kind="database" />}
      >
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat label="Recipients" value={formatNumber(c.recipients)} />
          <Stat label="With certificates" value={formatNumber(c.recipientsWithCertificates)} />
          <Stat label="Claimed" value={formatNumber(c.claimedRecipients)} />
          <Stat
            label="Claim rate"
            value={c.claimRate === null ? 'n/a' : `${Math.round(c.claimRate * 100)}%`}
          />
        </div>
        <p className="mt-3 text-sm text-muted-foreground">
          Invitations in this period: {c.invitations.sent} sent · {c.invitations.used} used ·{' '}
          {c.invitations.pending} pending · {c.invitations.expired} expired ·{' '}
          {c.invitations.cancelled} cancelled
        </p>
      </Panel>

      <Panel
        title="Blockchain transactions and fees"
        description="Each transaction is counted once, even when it anchored a whole batch"
        actions={<Tag kind="chain" />}
      >
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat label="Transactions" value={formatNumber(b.totalTransactions)} />
          <Stat label="Issue transactions" value={formatNumber(b.issueTransactions)} />
          <Stat label="Revoke transactions" value={formatNumber(b.revokeTransactions)} />
          <Stat
            label="Certificates per transaction"
            value={
              b.certificatesPerTransaction === null
                ? 'n/a'
                : b.certificatesPerTransaction.toFixed(1)
            }
          />
        </div>
        {b.fees.length === 0 ? (
          <p className="mt-4 text-sm text-muted-foreground">
            No anchoring transactions in this period.
          </p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-sm">
              <caption className="sr-only">Recorded transaction fees by network</caption>
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground">
                  <th scope="col" className="py-2 pr-4 font-medium">
                    Network
                  </th>
                  <th scope="col" className="py-2 pr-4 font-medium">
                    Transactions
                  </th>
                  <th scope="col" className="py-2 pr-4 font-medium">
                    Fee recorded for
                  </th>
                  <th scope="col" className="py-2 pr-4 font-medium">
                    Gas used
                  </th>
                  <th scope="col" className="py-2 font-medium">
                    Fees paid
                  </th>
                </tr>
              </thead>
              <tbody>
                {b.fees.map((f) => (
                  <tr key={f.chainId} className="border-b last:border-0">
                    <th scope="row" className="py-2 pr-4 text-left font-medium">
                      {f.chainName}
                      {f.testnet && (
                        <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                          test network
                        </span>
                      )}
                    </th>
                    <td className="py-2 pr-4 tabular-nums">{formatNumber(f.transactions)}</td>
                    <td className="py-2 pr-4 tabular-nums">
                      {f.withRecordedFee} of {f.transactions}
                    </td>
                    <td className="py-2 pr-4 tabular-nums">
                      {f.withRecordedFee > 0 ? formatNumber(Number(f.gasUsed)) : 'Not recorded'}
                    </td>
                    <td className="py-2 tabular-nums">
                      {f.withRecordedFee > 0
                        ? `${formatNative(f.feeWei)} ${f.symbol}`
                        : 'Not recorded'}
                      {f.testnet && f.withRecordedFee > 0 && (
                        <span className="ml-1.5 text-xs text-muted-foreground">
                          (no real value)
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-3 text-xs text-muted-foreground">{b.feeNote}</p>
        <p className="mt-1 text-xs text-muted-foreground">{a.sources.blockchain}</p>
      </Panel>
    </div>
  );
}

export function AnalyticsPage() {
  const [preset, setPreset] = useState<Preset>('90');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [granularity, setGranularity] = useState<'daily' | 'monthly'>('daily');
  const [exporting, setExporting] = useState(false);
  const query = useMemo(() => rangeFor(preset, from, to), [preset, from, to]);
  const invalid = !!query.from && !!query.to && query.from > query.to;
  const result = useAnalytics(invalid ? {} : query);

  async function exportCsv() {
    setExporting(true);
    try {
      saveBlob(await downloadAnalyticsCsv(query), 'certichain-analytics.csv');
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setExporting(false);
    }
  }

  return (
    <div>
      <PageHeader
        title="Analytics"
        description="How your institution issues, how certificates are verified and claimed, and what anchoring costs."
        actions={
          <Button
            variant="outline"
            onClick={() => void exportCsv()}
            disabled={exporting || invalid}
          >
            <Download /> {exporting ? 'Preparing…' : 'Export CSV'}
          </Button>
        }
      />
      <div className="mb-6 flex flex-wrap items-end gap-2" role="group" aria-label="Date range">
        {PRESETS.map(([key, label]) => (
          <Button
            key={key}
            size="sm"
            variant={preset === key ? 'default' : 'outline'}
            aria-pressed={preset === key}
            onClick={() => setPreset(key)}
          >
            {label}
          </Button>
        ))}
        {preset === 'custom' && (
          <div className="flex flex-wrap items-end gap-2">
            <label className="grid gap-1 text-xs text-muted-foreground">
              From
              <Input
                type="date"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
                className="h-8 w-40"
              />
            </label>
            <label className="grid gap-1 text-xs text-muted-foreground">
              To
              <Input
                type="date"
                value={to}
                onChange={(e) => setTo(e.target.value)}
                className="h-8 w-40"
              />
            </label>
          </div>
        )}
      </div>
      {invalid && (
        <p role="alert" className="mb-4 text-sm text-destructive">
          The start date must not be after the end date.
        </p>
      )}
      {result.isPending ? (
        <div className="grid grid-cols-1 gap-4" aria-busy="true" aria-label="Loading analytics">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-6">
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="h-20" />
            ))}
          </div>
          <Skeleton className="h-72" />
        </div>
      ) : result.isError ? (
        <Panel>
          <ErrorState error={result.error} onRetry={() => void result.refetch()} />
        </Panel>
      ) : (
        <Report a={result.data} granularity={granularity} setGranularity={setGranularity} />
      )}
    </div>
  );
}
