export type Timeframe = '1h' | '6h' | '24h' | '7d';

const HOURS: Record<Timeframe, number> = { '1h': 1, '6h': 6, '24h': 24, '7d': 168 };
const HOUR_MS = 3_600_000;

/**
 * The window a timeframe covers: from the top of the UTC hour N hours ago until now. The API
 * uses the same rule for its hourly aggregates (`apps/server/src/shared/utils/time-window.ts`),
 * so a page reading raw logs and one reading Overview's totals count exactly the same requests.
 */
export function getTimeRange(timeframe: Timeframe, now: number = Date.now()): { from: string; to: string } {
  const from = Math.floor((now - HOURS[timeframe] * HOUR_MS) / HOUR_MS) * HOUR_MS;
  return { from: new Date(from).toISOString(), to: new Date(now).toISOString() };
}

/**
 * Every hour of a timeframe's window, oldest first, with `empty()` for hours that have no row.
 * The API returns only hours that had traffic; a chart drawn from those alone stretches one
 * busy hour across the whole width and hides the quiet ones.
 */
export function fillHourly<T extends { bucket: string }>(
  rows: T[],
  timeframe: Timeframe,
  empty: (bucket: string) => T,
  now: number = Date.now(),
): T[] {
  const byHour = new Map(rows.map((row) => [Math.floor(new Date(row.bucket).getTime() / HOUR_MS), row]));
  const first = Math.floor(new Date(getTimeRange(timeframe, now).from).getTime() / HOUR_MS);
  const last = Math.floor(now / HOUR_MS);
  const out: T[] = [];
  for (let hour = first; hour <= last; hour++) {
    out.push(byHour.get(hour) ?? empty(new Date(hour * HOUR_MS).toISOString()));
  }
  return out;
}
