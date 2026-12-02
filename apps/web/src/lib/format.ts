const dateFmt = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});
const dateTimeFmt = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
  timeZone: 'UTC',
});
const numberFmt = new Intl.NumberFormat('en-GB');
const relativeFmt = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });

/** Calendar date (YYYY-MM-DD or ISO), shown in UTC so it never shifts by a day. */
export function formatDate(value: string | null | undefined) {
  if (!value) return '—';
  const d = new Date(value.length === 10 ? `${value}T00:00:00Z` : value);
  return Number.isNaN(d.getTime()) ? '—' : dateFmt.format(d);
}

/** Moment in time, always shown in UTC so every screen and the PDF agree (e.g. 30 Nov 2026, 19:47 UTC). */
export function formatDateTime(value: string | null | undefined) {
  if (!value) return '—';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '—' : `${dateTimeFmt.format(d)} UTC`;
}

export const formatNumber = (n: number) => numberFmt.format(n);

export function formatRelative(value: string, now = Date.now()) {
  const diff = (new Date(value).getTime() - now) / 1000;
  const abs = Math.abs(diff);
  if (abs < 45) return 'just now';
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ['minute', 60],
    ['hour', 3600],
    ['day', 86400],
    ['week', 604800],
    ['month', 2629800],
    ['year', 31557600],
  ];
  let unit: [Intl.RelativeTimeFormatUnit, number] = units[0]!;
  for (const u of units) if (abs >= u[1]) unit = u;
  return relativeFmt.format(Math.round(diff / unit[1]), unit[0]);
}

/** 0x1234…cdef */
export function shortHash(hash: string | null | undefined, head = 6, tail = 4) {
  if (!hash) return '—';
  return hash.length <= head + tail + 2 ? hash : `${hash.slice(0, head + 2)}…${hash.slice(-tail)}`;
}

/** SOME_ENUM_VALUE → Some enum value */
export function humanize(value: string) {
  const s = value.toLowerCase().replace(/_/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export const pluralize = (n: number, one: string, many = `${one}s`) =>
  `${formatNumber(n)} ${n === 1 ? one : many}`;

/** YYYY-MM-DD for today (UTC), for date inputs. */
export const todayIso = () => new Date().toISOString().slice(0, 10);
