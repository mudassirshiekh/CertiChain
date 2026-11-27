/** Postgres DATE columns come back as UTC-midnight Dates. */
export const toDateOnly = (d: Date) => d.toISOString().slice(0, 10);
export const fromDateOnly = (s: string) => new Date(`${s}T00:00:00.000Z`);

export const todayDate = () => fromDateOnly(new Date().toISOString().slice(0, 10));

export const addDays = (d: Date, days: number) => new Date(d.getTime() + days * 86_400_000);

const longDate = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});
export const formatLongDate = (d: Date) => longDate.format(d);
