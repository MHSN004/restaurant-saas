/** Local (browser) calendar helpers for date-range pickers. */
export function isoToday(): string {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

export function isoAddDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function monthStart(iso: string): string {
  return `${iso.slice(0, 7)}-01`;
}

export const RANGE_PRESETS = [
  { key: 'today', label: 'Today', range: () => ({ from: isoToday(), to: isoToday() }) },
  { key: '7d', label: 'Last 7 days', range: () => ({ from: isoAddDays(isoToday(), -6), to: isoToday() }) },
  { key: '30d', label: 'Last 30 days', range: () => ({ from: isoAddDays(isoToday(), -29), to: isoToday() }) },
  { key: 'month', label: 'This month', range: () => ({ from: monthStart(isoToday()), to: isoToday() }) },
] as const;

export function shortDate(iso: string): string {
  return new Date(`${iso}T00:00:00`).toLocaleDateString('en-PK', { day: 'numeric', month: 'short' });
}
