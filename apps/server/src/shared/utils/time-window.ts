/**
 * Start of a dashboard time window: the top of the UTC hour `hours` ago. Every page uses this
 * rule (SQL: `date_trunc('hour', NOW() - interval, 'UTC')`), so Overview's hourly aggregates,
 * the Logs page's raw rows and Web Analytics cover exactly the same span. The dashboard's copy
 * is `apps/web/shared/time/timeRange.ts`.
 */
export function windowStart(hours: number, now: number = Date.now()): Date {
  const HOUR = 3_600_000;
  return new Date(Math.floor((now - hours * HOUR) / HOUR) * HOUR);
}
