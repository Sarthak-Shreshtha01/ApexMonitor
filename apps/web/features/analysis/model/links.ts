import { ROUTES } from '@/shared/routes/routes';

const MINUTE = 60_000;

/** The Analysis page for a window, optionally for one endpoint. */
export function analysisUrl(q: { from: Date; to: Date; method?: string | null; endpoint?: string | null }): string {
  const params = new URLSearchParams({ from: q.from.toISOString(), to: q.to.toISOString() });
  if (q.method) params.set('method', q.method);
  if (q.endpoint) params.set('endpoint', q.endpoint);
  return `${ROUTES.dashboard.analysis}?${params.toString()}`;
}

/** Around a moment something fired: 30 minutes before it to 15 after (never past now). */
export function windowAround(at: Date | string, now = Date.now()): { from: Date; to: Date } {
  const t = new Date(at).getTime();
  return { from: new Date(t - 30 * MINUTE), to: new Date(Math.min(t + 15 * MINUTE, now)) };
}

/** The last hour, from the top of the current minute. */
export function lastHour(now = Date.now()): { from: Date; to: Date } {
  const to = Math.floor(now / MINUTE) * MINUTE;
  return { from: new Date(to - 60 * MINUTE), to: new Date(to) };
}
