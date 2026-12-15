import type { EndpointCompare } from '@/features/metrics/api/explorer.service';

export type ChangeKind = 'errors_up' | 'errors_down' | 'slower' | 'faster' | 'traffic_up' | 'traffic_down' | 'new' | 'gone';

export interface EndpointChange {
  kind: ChangeKind;
  method: string;
  endpoint: string;
  /** Worse for users (regressions) vs better or neutral. */
  regression: boolean;
  /** Higher = more important; ranks the list. */
  impact: number;
  /** Values before → after, in the metric's own unit. */
  before: number;
  after: number;
  requests: number;
}

/** Minimum traffic before a change counts, so one odd request in a quiet hour isn't news. */
export const MIN_REQUESTS = 30;

/**
 * Compares every endpoint with the window before and lists what moved: error rate (points),
 * p95 latency (relative), traffic (relative), and endpoints that appeared or stopped. Ranked by
 * impact, regressions first.
 */
export function detectChanges(rows: EndpointCompare[]): EndpointChange[] {
  const out: EndpointChange[] = [];
  for (const r of rows) {
    const { current: c, previous: p } = r;
    const base = { method: r.method, endpoint: r.endpoint, requests: c.requests };
    if (p.requests === 0 && c.requests >= MIN_REQUESTS) {
      out.push({ ...base, kind: 'new', regression: false, impact: Math.log10(c.requests), before: 0, after: c.requests });
      continue;
    }
    if (c.requests === 0 && p.requests >= MIN_REQUESTS) {
      out.push({ ...base, kind: 'gone', regression: true, impact: Math.log10(p.requests) * 2, before: p.requests, after: 0 });
      continue;
    }
    if (c.requests < MIN_REQUESTS || p.requests < MIN_REQUESTS) continue;

    const errDiff = c.errorRate - p.errorRate;
    if (Math.abs(errDiff) >= 1 && Math.max(c.errors, p.errors) >= 5) {
      out.push({
        ...base,
        kind: errDiff > 0 ? 'errors_up' : 'errors_down',
        regression: errDiff > 0,
        // Errors weigh most: a failed request is worse than a slow one.
        impact: Math.abs(errDiff) * Math.log10(c.requests) * (errDiff > 0 ? 4 : 1),
        before: p.errorRate,
        after: c.errorRate,
      });
    }
    if (p.p95 > 0 && c.p95 > 0) {
      const latency = (c.p95 - p.p95) / p.p95;
      if (Math.abs(latency) >= 0.25 && Math.abs(c.p95 - p.p95) >= 20) {
        out.push({
          ...base,
          kind: latency > 0 ? 'slower' : 'faster',
          regression: latency > 0,
          impact: Math.min(Math.abs(latency), 3) * 8 * Math.log10(c.requests) * (latency > 0 ? 1.5 : 1),
          before: p.p95,
          after: c.p95,
        });
      }
    }
    const traffic = (c.requests - p.requests) / p.requests;
    if (Math.abs(traffic) >= 0.5 && Math.max(c.requests, p.requests) >= 100) {
      out.push({
        ...base,
        kind: traffic > 0 ? 'traffic_up' : 'traffic_down',
        regression: false,
        impact: Math.min(Math.abs(traffic), 5) * Math.log10(Math.max(c.requests, p.requests)),
        before: p.requests,
        after: c.requests,
      });
    }
  }
  return out.sort((a, b) => Number(b.regression) - Number(a.regression) || b.impact - a.impact);
}
