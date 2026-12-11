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
