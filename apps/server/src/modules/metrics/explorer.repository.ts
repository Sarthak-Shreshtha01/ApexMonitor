import type { PipelineStage } from 'mongoose';
import { getPg } from '@infrastructure/db/postgres';
import { ApiLog } from '@modules/logs/logs.schema';
import { windowStart } from '@shared/utils/time-window';
import { SQL_AVG_LATENCY_MS, sqlLatencyPercentile } from '@shared/utils/latency-sql';
import { LATENCY_HIST_GROWTH } from '@shared/utils/math.utils';
import type { EndpointQuery, ErrorGroupsQuery, Timeframe } from './dto/explorer.dto';

/** Hours per timeframe; every window is compared with the one just before it. */
export const TIMEFRAME_HOURS: Record<Timeframe, number> = { '1h': 1, '6h': 6, '24h': 24, '7d': 168, '30d': 720 };

/** Upper bounds (ms) of the latency distribution buckets on the endpoint page; the last one is open. */
export const LATENCY_BUCKETS_MS = [0, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000] as const;

/** Upper bounds (ms) of the latency heatmap's bands; the last band is open. */
export const HEATMAP_BANDS_MS = [10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000] as const;

/**
 * Folds a merged latency histogram (bucket k counts requests in (GROWTH^(k-1), GROWTH^k] ms)
 * into the heatmap's bands. A bucket goes to the first band whose bound is at least its upper edge.
 */
export function foldHistogram(hist: readonly number[] | null | undefined): number[] {
  const bands = new Array<number>(HEATMAP_BANDS_MS.length + 1).fill(0);
  (hist ?? []).forEach((count, k) => {
    if (!count) return;
    const upper = k === 0 ? 1 : LATENCY_HIST_GROWTH ** k;
    const i = HEATMAP_BANDS_MS.findIndex((bound) => upper <= bound + 1e-9);
    bands[i === -1 ? HEATMAP_BANDS_MS.length : i] += Number(count);
  });
  return bands;
}

/** Heavy Mongo reads give up rather than hold a connection for long. */
const MAX_TIME_MS = 10_000;

const pct = (part: number, whole: number) => (whole > 0 ? Number(((part / whole) * 100).toFixed(2)) : 0);
const round = (n: unknown) => Number(Number(n ?? 0).toFixed(2));

interface WindowStats {
  requests: number;
  errors: number;
  errorRate: number;
  p50: number;
  p95: number;
  p99: number;
  avg: number;
  apdex: number;
}

function toStats(row: Record<string, unknown> | undefined): WindowStats {
  const requests = Number(row?.requests ?? 0);
  const errors = Number(row?.errors ?? 0);
  const apdex = requests > 0 ? (Number(row?.satisfied ?? 0) + Number(row?.tolerating ?? 0) / 2) / requests : 1;
  return {
    requests,
    errors,
    errorRate: pct(errors, requests),
    p50: round(row?.p50),
    p95: round(row?.p95),
    p99: round(row?.p99),
    avg: round(row?.avg),
    apdex: Number(apdex.toFixed(2)),
  };
}

/**
 * Read models for the Endpoints and Errors pages. Totals and percentiles come from the hourly
 * aggregates in Postgres (merged histograms, KI-8); breakdowns that need single requests (exact
 * status codes, slowest requests, clients) come from the raw logs in Mongo, which are kept
 * `LOG_RETENTION_DAYS`, longer than any timeframe here.
 */
export class ExplorerRepository {
  private get db() {
    return getPg();
  }

  /** One endpoint: this window against the previous one, hourly series, and request-level breakdowns. */
  async getEndpoint(q: EndpointQuery) {
    const hours = TIMEFRAME_HOURS[q.timeframe];
    const interval = `${hours} hours`;
    const params = [q.projectId, interval, q.endpoint, q.method];
    const stats = `
      SUM(request_count)::int AS requests,
      COALESCE(SUM(error_count), 0)::int AS errors,
      ${sqlLatencyPercentile(0.5, 'p50_ms')}::float AS p50,
      ${sqlLatencyPercentile(0.95, 'p95_ms')}::float AS p95,
      ${sqlLatencyPercentile(0.99, 'p99_ms')}::float AS p99,
      ${SQL_AVG_LATENCY_MS}::float AS avg,
      COALESCE(SUM(satisfied_count), 0)::int AS satisfied,
      COALESCE(SUM(tolerating_count), 0)::int AS tolerating`;
    const where = `project_id = $1 AND endpoint = $3 AND method = $4`;

    const [windows, series, raw] = await Promise.all([
      this.db.query(
        `SELECT (hour_bucket >= date_trunc('hour', NOW() - $2::interval, 'UTC')) AS current, ${stats}
           FROM hourly_metrics
          WHERE ${where} AND hour_bucket >= date_trunc('hour', NOW() - 2 * $2::interval, 'UTC')
          GROUP BY 1`,
        params,
      ),
      this.db.query(
        `SELECT hour_bucket AS bucket, ${stats}
           FROM hourly_metrics
          WHERE ${where} AND hour_bucket >= date_trunc('hour', NOW() - $2::interval, 'UTC')
          GROUP BY hour_bucket ORDER BY hour_bucket`,
        params,
      ),
      this.endpointBreakdowns(q, hours),
    ]);

    const current = toStats(windows.rows.find((r) => r.current === true));
    const previous = toStats(windows.rows.find((r) => r.current === false));
    return {
      method: q.method,
      endpoint: q.endpoint,
      timeframe: q.timeframe,
      summary: { ...current, requestsPerMinute: Number((current.requests / (hours * 60)).toFixed(4)) },
      previous,
      series: series.rows.map((r) => {
        const s = toStats(r);
        return { bucket: r.bucket, requests: s.requests, errors: s.errors, p50: s.p50, p95: s.p95, p99: s.p99 };
      }),
      ...raw,
    };
  }

  private async endpointBreakdowns(q: EndpointQuery, hours: number) {
    const match = { projectId: q.projectId, endpoint: q.endpoint, method: q.method, timestamp: { $gte: windowStart(hours) } };
    const isError = { $gte: ['$statusCode', 400] };
    const byKey = (key: unknown, limit: number): PipelineStage.FacetPipelineStage[] => [
      {
        $group: {
          _id: key,
          requests: { $sum: 1 },
          errors: { $sum: { $cond: [isError, 1, 0] } },
          avgLatency: { $avg: '$latencyMs' },
        },
      },
      { $sort: { requests: -1 } },
      { $limit: limit },
    ];
    const request = { _id: 0, reqId: 1, statusCode: 1, latencyMs: 1, timestamp: 1, ip: 1, region: 1 };

    const [facets] = await ApiLog.aggregate<Record<string, Record<string, unknown>[]>>([
      { $match: match },
      {
        $facet: {
          statusCodes: [{ $group: { _id: '$statusCode', count: { $sum: 1 } } }, { $sort: { count: -1, _id: 1 } }, { $limit: 20 }],
          latency: [
            {
              $bucket: {
                groupBy: '$latencyMs',
                boundaries: [...LATENCY_BUCKETS_MS],
                default: 'over',
                output: { count: { $sum: 1 } },
              },
            },
          ],
          slowest: [{ $sort: { latencyMs: -1 } }, { $limit: 10 }, { $project: request }],
          recentErrors: [{ $match: { statusCode: { $gte: 400 } } }, { $sort: { timestamp: -1 } }, { $limit: 10 }, { $project: request }],
          clients: byKey('$ip', 10),
          userAgents: byKey('$userAgent', 6),
          regions: byKey({ $ifNull: ['$region', 'XX'] }, 8),
        },
      },
    ]).option({ maxTimeMS: MAX_TIME_MS });

    // $bucket labels a bucket by its lower bound; at or above the last bound goes to `default` ('over').
    const counts = new Map<string | number, number>((facets?.latency ?? []).map((b) => [b._id as string | number, Number(b.count)]));
    const latencyDistribution = LATENCY_BUCKETS_MS.map((from, i) => ({
      fromMs: from,
      toMs: LATENCY_BUCKETS_MS[i + 1] ?? null,
      count: counts.get(i + 1 < LATENCY_BUCKETS_MS.length ? from : 'over') ?? 0,
    }));

    const group = (rows: Record<string, unknown>[] | undefined, key: string) =>
      (rows ?? []).map((r) => ({
        [key]: String(r._id ?? ''),
        requests: Number(r.requests ?? 0),
        errorRate: pct(Number(r.errors ?? 0), Number(r.requests ?? 0)),
        avgLatency: round(r.avgLatency),
      }));
    const requests = (rows: Record<string, unknown>[] | undefined) =>
      (rows ?? []).map((r) => ({
        reqId: String(r.reqId),
        statusCode: Number(r.statusCode),
        latencyMs: round(r.latencyMs),
        timestamp: new Date(r.timestamp as string).toISOString(),
        ip: String(r.ip ?? ''),
        region: String(r.region ?? 'XX'),
      }));
    const totalLogged = (facets?.statusCodes ?? []).reduce((sum, r) => sum + Number(r.count ?? 0), 0);

    return {
      statusCodes: (facets?.statusCodes ?? []).map((r) => ({
        statusCode: Number(r._id),
        count: Number(r.count),
        share: pct(Number(r.count), totalLogged),
      })),
      latencyDistribution,
      slowest: requests(facets?.slowest),
      recentErrors: requests(facets?.recentErrors),
      clients: group(facets?.clients, 'ip'),
      userAgents: group(facets?.userAgents, 'userAgent'),
      regions: group(facets?.regions, 'region'),
    };
  }

  /**
   * Failed requests grouped by method, endpoint and status code: count, share of the endpoint's
   * traffic, first and last seen, a trend, and whether the group is new (none in the window
   * before). Errors only: the request logs carry no error message or stack trace.
   */
  async getErrorGroups(q: ErrorGroupsQuery) {
    const hours = TIMEFRAME_HOURS[q.timeframe];
    const from = windowStart(hours);
    const previousFrom = windowStart(2 * hours);
    const binHours = hours <= 24 ? 1 : 24; // hourly up to a day, then daily
    const key = { method: '$method', endpoint: '$endpoint', statusCode: '$statusCode' };
    const inWindow = { $gte: ['$timestamp', from] };

    const [groups, trend, traffic] = await Promise.all([
      ApiLog.aggregate<Record<string, unknown> & { _id: { method: string; endpoint: string; statusCode: number } }>([
        { $match: { projectId: q.projectId, statusCode: { $gte: 400 }, timestamp: { $gte: previousFrom } } },
        {
          $group: {
            _id: key,
            count: { $sum: { $cond: [inWindow, 1, 0] } },
            previousCount: { $sum: { $cond: [inWindow, 0, 1] } },
            firstSeen: { $min: { $cond: [inWindow, '$timestamp', null] } },
            lastSeen: { $max: '$timestamp' },
          },
        },
        { $match: { count: { $gt: 0 } } },
        // Ties in a stable order, so the list doesn't reshuffle between refreshes.
        { $sort: { count: -1, '_id.statusCode': 1, '_id.endpoint': 1, '_id.method': 1 } },
        { $limit: 100 },
      ]).option({ maxTimeMS: MAX_TIME_MS }),
      ApiLog.aggregate<{ _id: { method: string; endpoint: string; statusCode: number; t: Date }; n: number }>([
        { $match: { projectId: q.projectId, statusCode: { $gte: 400 }, timestamp: { $gte: from } } },
        {
          $group: {
            _id: { ...key, t: { $dateTrunc: { date: '$timestamp', unit: 'hour', binSize: binHours, timezone: 'UTC' } } },
            n: { $sum: 1 },
          },
        },
      ]).option({ maxTimeMS: MAX_TIME_MS }),
      this.db.query<{ method: string; endpoint: string; requests: number }>(
        `SELECT method, endpoint, SUM(request_count)::int AS requests
           FROM hourly_metrics
          WHERE project_id = $1 AND hour_bucket >= date_trunc('hour', NOW() - $2::interval, 'UTC')
          GROUP BY method, endpoint`,
        [q.projectId, `${hours} hours`],
      ),
    ]);

    const id = (g: { method: string; endpoint: string; statusCode?: number }) => `${g.method} ${g.endpoint} ${g.statusCode ?? ''}`;
    const requestsByEndpoint = new Map(traffic.rows.map((r) => [id(r), Number(r.requests)]));
    // Trend: one value per bin across the whole window, zeros included, oldest first.
    const bins = Math.ceil(hours / binHours);
    const binMs = binHours * 3_600_000;
    const firstBin = Math.floor(from.getTime() / binMs) * binMs;
    const trendByGroup = new Map<string, number[]>();
    for (const t of trend) {
      const k = id(t._id);
      const series = trendByGroup.get(k) ?? new Array<number>(bins + 1).fill(0);
      const i = Math.round((new Date(t._id.t).getTime() - firstBin) / binMs);
      if (i >= 0 && i < series.length) series[i] += t.n;
      trendByGroup.set(k, series);
    }

    const totalErrors = groups.reduce((sum, g) => sum + Number(g.count), 0);
    return {
      timeframe: q.timeframe,
      totalErrors,
      binHours,
      groups: groups.map((g) => {
        const count = Number(g.count);
        const requests = requestsByEndpoint.get(id({ method: g._id.method, endpoint: g._id.endpoint })) ?? 0;
        return {
          method: g._id.method,
          endpoint: g._id.endpoint,
          statusCode: g._id.statusCode,
          count,
          share: pct(count, totalErrors),
          // Of the endpoint's requests in the window (from the aggregates, so it can lag ingest by seconds).
          errorRate: requests > 0 ? Math.min(100, pct(count, requests)) : null,
          firstSeen: g.firstSeen ? new Date(g.firstSeen as string).toISOString() : null,
          lastSeen: new Date(g.lastSeen as string).toISOString(),
          isNew: Number(g.previousCount) === 0,
          trend: trendByGroup.get(id(g._id)) ?? [],
        };
      }),
    };
  }

  /**
   * Every endpoint in this window and the one before, for the Endpoints list, Overview's
   * "What changed", SLOs and regressions. Busiest first; at most `limit` endpoints.
   */
  async getEndpointsCompare(q: { projectId: string; timeframe: Timeframe; limit: number }) {
    const hours = TIMEFRAME_HOURS[q.timeframe];
    const { rows } = await this.db.query(
      `SELECT method, endpoint, (hour_bucket >= date_trunc('hour', NOW() - $2::interval, 'UTC')) AS current,
              SUM(request_count)::int AS requests,
              COALESCE(SUM(error_count), 0)::int AS errors,
              ${sqlLatencyPercentile(0.5, 'p50_ms')}::float AS p50,
              ${sqlLatencyPercentile(0.95, 'p95_ms')}::float AS p95,
              ${sqlLatencyPercentile(0.99, 'p99_ms')}::float AS p99,
              ${SQL_AVG_LATENCY_MS}::float AS avg,
              COALESCE(SUM(satisfied_count), 0)::int AS satisfied,
              COALESCE(SUM(tolerating_count), 0)::int AS tolerating
         FROM hourly_metrics
        WHERE project_id = $1 AND hour_bucket >= date_trunc('hour', NOW() - 2 * $2::interval, 'UTC')
        GROUP BY method, endpoint, 3`,
      [q.projectId, `${hours} hours`],
    );
    const byKey = new Map<string, { method: string; endpoint: string; current: WindowStats; previous: WindowStats }>();
    for (const r of rows) {
      const key = `${r.method} ${r.endpoint}`;
      const entry = byKey.get(key) ?? { method: r.method, endpoint: r.endpoint, current: toStats(undefined), previous: toStats(undefined) };
      entry[r.current ? 'current' : 'previous'] = toStats(r);
      byKey.set(key, entry);
    }
    const endpoints = [...byKey.values()]
      .sort(
        (a, b) =>
          b.current.requests - a.current.requests || b.previous.requests - a.previous.requests || a.endpoint.localeCompare(b.endpoint),
      )
      .slice(0, q.limit);
    return { timeframe: q.timeframe, endpoints };
  }

  /** Requests per hour per latency band, from the merged histograms (every endpoint). */
  async getLatencyHeatmap(q: { projectId: string; timeframe: Timeframe; method?: string; endpoint?: string }) {
    const hours = TIMEFRAME_HOURS[q.timeframe];
    const params: unknown[] = [q.projectId, `${hours} hours`];
    let filter = '';
    if (q.endpoint) {
      params.push(q.endpoint);
      filter += ` AND endpoint = $${params.length}`;
    }
    if (q.method) {
      params.push(q.method);
      filter += ` AND method = $${params.length}`;
    }
    const { rows } = await this.db.query(
      `SELECT hour_bucket AS bucket, apex_hist_sum(latency_hist) AS hist, SUM(request_count)::int AS requests
         FROM hourly_metrics
        WHERE project_id = $1 AND hour_bucket >= date_trunc('hour', NOW() - $2::interval, 'UTC')${filter}
        GROUP BY hour_bucket ORDER BY hour_bucket`,
      params,
    );
    return {
      timeframe: q.timeframe,
      bandsMs: [...HEATMAP_BANDS_MS],
      hours: rows.map((r) => ({ bucket: new Date(r.bucket).toISOString(), requests: Number(r.requests), counts: foldHistogram(r.hist) })),
    };
  }
}
