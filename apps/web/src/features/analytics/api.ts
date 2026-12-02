import type { Analytics, AnalyticsQuery } from '@certichain/shared';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';

export const analyticsKey = (q: AnalyticsQuery) => ['analytics', q] as const;

const params = (q: AnalyticsQuery) => ({
  ...(q.from && { from: q.from }),
  ...(q.to && { to: q.to }),
});

export const useAnalytics = (q: AnalyticsQuery) =>
  useQuery({
    queryKey: analyticsKey(q),
    queryFn: ({ signal }) => api.get<Analytics>('/api/analytics', params(q), signal),
  });

export const downloadAnalyticsCsv = (q: AnalyticsQuery) =>
  api.blob(
    `/api/analytics/export.csv${Object.keys(params(q)).length ? `?${new URLSearchParams(params(q))}` : ''}`,
  );

/** Wei (decimal string) as a native-currency amount, without floating point */
export function formatNative(wei: string, maxDecimals = 6): string {
  const v = BigInt(wei);
  const base = 10n ** 18n;
  const whole = v / base;
  const frac = (v % base).toString().padStart(18, '0').slice(0, maxDecimals).replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : whole.toString();
}

const day = (d: Date) => d.toISOString().slice(0, 10);
/** The last 30 days as an inclusive UTC date range */
export const last30 = () => {
  const end = new Date();
  return { from: day(new Date(end.getTime() - 29 * 86_400_000)), to: day(end) };
};
