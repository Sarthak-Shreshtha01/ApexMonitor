import type Redis from 'ioredis';

/**
 * Real-time traffic for the Live Traffic page and the `pulse:live` WebSocket event.
 *
 * Ingest adds each batch to the 5-second bucket it arrives in (a hash of totals plus sorted sets
 * per endpoint); buckets expire after a few minutes. Readers only use completed buckets, so a rate
 * is never computed from a bucket that is still filling. Before 2026-12-12 there was one counter per
 * project whose 5 s expiry every batch pushed forward: under steady traffic it never reset and the
 * reported req/s kept growing.
 */
export const LIVE_BUCKET_SECONDS = 5;
/** History sent to the dashboard: 60 buckets = the last 5 minutes. */
export const LIVE_HISTORY_BUCKETS = 60;
/** Throughput, error rate and latency in the headline numbers: the last 10 seconds. */
export const LIVE_RATE_BUCKETS = 2;
/** Top endpoints: the last minute. */
export const LIVE_ENDPOINT_BUCKETS = 12;
export const LIVE_TOP_ENDPOINTS = 5;
/** Kept a little longer than the history so the oldest bucket is still there when read. */
export const LIVE_TTL_SECONDS = LIVE_BUCKET_SECONDS * (LIVE_HISTORY_BUCKETS + 3);
/** Endpoints read per bucket (bounds the work when a project has very many). */
const MAX_ENDPOINTS_PER_BUCKET = 200;

export const liveBucketOf = (ms: number): number => Math.floor(ms / 1000 / LIVE_BUCKET_SECONDS);

export function liveKeys(projectId: string, bucket: number) {
  const base = `live:${projectId}`;
  return {
    /** hash: requests, errors, latency_ms (sum, whole ms) */
    totals: `${base}:t:${bucket}`,
    /** sorted sets by "METHOD /endpoint": request count, error count, latency sum */
    endpointRequests: `${base}:er:${bucket}`,
    endpointErrors: `${base}:ee:${bucket}`,
    endpointLatency: `${base}:el:${bucket}`,
  };
}

export interface LiveLog {
  method: string;
  endpoint: string;
  statusCode: number;
  latencyMs: number;
}

/** Adds a batch to the current bucket in one round trip. */
export async function recordLiveTraffic(redis: Redis, projectId: string, logs: LiveLog[], now = Date.now()): Promise<void> {
  if (logs.length === 0) return;
  const keys = liveKeys(projectId, liveBucketOf(now));
  const perEndpoint = new Map<string, { requests: number; errors: number; latency: number }>();
  let errors = 0;
  let latency = 0;
  for (const log of logs) {
    const isError = log.statusCode >= 400;
    const ms = Math.max(0, Math.round(Number(log.latencyMs) || 0));
    if (isError) errors += 1;
    latency += ms;
    const member = `${log.method} ${log.endpoint}`;
    const row = perEndpoint.get(member) ?? { requests: 0, errors: 0, latency: 0 };
    row.requests += 1;
    row.errors += isError ? 1 : 0;
    row.latency += ms;
    perEndpoint.set(member, row);
  }

  const p = redis
    .pipeline()
    .hincrby(keys.totals, 'requests', logs.length)
    .hincrby(keys.totals, 'errors', errors)
    .hincrby(keys.totals, 'latency_ms', latency);
  for (const [member, row] of perEndpoint) {
    p.zincrby(keys.endpointRequests, row.requests, member);
    if (row.errors > 0) p.zincrby(keys.endpointErrors, row.errors, member);
    p.zincrby(keys.endpointLatency, row.latency, member);
  }
  for (const key of Object.values(keys)) p.expire(key, LIVE_TTL_SECONDS);
  await p.exec();
}

export interface LivePoint {
  /** Start of the bucket (epoch ms). */
  t: number;
  requests: number;
  errors: number;
  /** Average latency in the bucket; 0 without requests. */
  avgMs: number;
}

export interface LiveEndpoint {
  endpoint: string;
  requests: number;
  rps: number;
  errorRate: number;
  avgMs: number;
}

export interface LiveSnapshot {
  bucketSeconds: number;
  /** Headline numbers cover this many seconds (the newest completed buckets). */
  windowSeconds: number;
  rps: number;
  errorRate: number;
  avgLatencyMs: number;
  /** Oldest first, LIVE_HISTORY_BUCKETS completed buckets. */
  series: LivePoint[];
  /** Busiest endpoints over the last minute. */
  topEndpoints: LiveEndpoint[];
}

const round = (n: number, digits = 2) => Number(n.toFixed(digits));

/** Headline numbers from the newest `buckets` points of a series. */
export function summarizeLive(series: LivePoint[], buckets = LIVE_RATE_BUCKETS) {
  const recent = series.slice(-buckets);
  const requests = recent.reduce((s, p) => s + p.requests, 0);
  const errors = recent.reduce((s, p) => s + p.errors, 0);
  const latency = recent.reduce((s, p) => s + p.avgMs * p.requests, 0);
  const seconds = recent.length * LIVE_BUCKET_SECONDS || 1;
  return {
    rps: round(requests / seconds),
    errorRate: requests > 0 ? round((errors / requests) * 100) : 0,
    avgLatencyMs: requests > 0 ? round(latency / requests, 1) : 0,
  };
}

const scores = (flat: unknown): Map<string, number> => {
  const out = new Map<string, number>();
  const list = Array.isArray(flat) ? flat : [];
  for (let i = 0; i + 1 < list.length; i += 2) out.set(String(list[i]), Number(list[i + 1]) || 0);
  return out;
};

/** Reads the last five minutes of a project's live traffic. */
export async function readLiveSnapshot(redis: Redis, projectId: string, now = Date.now()): Promise<LiveSnapshot> {
  const current = liveBucketOf(now);
  const buckets = Array.from({ length: LIVE_HISTORY_BUCKETS }, (_, i) => current - LIVE_HISTORY_BUCKETS + i);
  const endpointBuckets = buckets.slice(-LIVE_ENDPOINT_BUCKETS);

  const p = redis.pipeline();
  for (const b of buckets) p.hgetall(liveKeys(projectId, b).totals);
  for (const b of endpointBuckets) {
    const k = liveKeys(projectId, b);
    p.zrevrange(k.endpointRequests, 0, MAX_ENDPOINTS_PER_BUCKET - 1, 'WITHSCORES');
    p.zrevrange(k.endpointErrors, 0, MAX_ENDPOINTS_PER_BUCKET - 1, 'WITHSCORES');
    p.zrevrange(k.endpointLatency, 0, MAX_ENDPOINTS_PER_BUCKET - 1, 'WITHSCORES');
  }
  const results = ((await p.exec()) ?? []).map(([, value]) => value);

  const series: LivePoint[] = buckets.map((b, i) => {
    const h = (results[i] ?? {}) as Record<string, string>;
    const requests = Number(h.requests ?? 0);
    const latency = Number(h.latency_ms ?? 0);
    return {
      t: b * LIVE_BUCKET_SECONDS * 1000,
      requests,
      errors: Number(h.errors ?? 0),
      avgMs: requests > 0 ? round(latency / requests, 1) : 0,
    };
  });

  const endpoints = new Map<string, { requests: number; errors: number; latency: number }>();
  for (let i = 0; i < endpointBuckets.length; i += 1) {
    const offset = buckets.length + i * 3;
    const [req, err, lat] = [scores(results[offset]), scores(results[offset + 1]), scores(results[offset + 2])];
    for (const [member, count] of req) {
      const row = endpoints.get(member) ?? { requests: 0, errors: 0, latency: 0 };
      row.requests += count;
      row.errors += err.get(member) ?? 0;
      row.latency += lat.get(member) ?? 0;
      endpoints.set(member, row);
    }
  }
  const endpointSeconds = LIVE_ENDPOINT_BUCKETS * LIVE_BUCKET_SECONDS;
  const topEndpoints = [...endpoints.entries()]
    .sort((a, b) => b[1].requests - a[1].requests || a[0].localeCompare(b[0]))
    .slice(0, LIVE_TOP_ENDPOINTS)
    .map(([endpoint, row]) => ({
      endpoint,
      requests: row.requests,
      rps: round(row.requests / endpointSeconds),
      errorRate: row.requests > 0 ? round((row.errors / row.requests) * 100) : 0,
      avgMs: row.requests > 0 ? round(row.latency / row.requests, 1) : 0,
    }));

  return {
    bucketSeconds: LIVE_BUCKET_SECONDS,
    windowSeconds: LIVE_RATE_BUCKETS * LIVE_BUCKET_SECONDS,
    ...summarizeLive(series),
    series,
    topEndpoints,
  };
}
