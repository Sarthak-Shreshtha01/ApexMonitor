#!/usr/bin/env node
/**
 * Load test: drives ingest, browser analytics and dashboard reads at the same time against a
 * running API, then checks that nothing was lost: every accepted request shows up in the logs
 * and in the Overview totals, and every accepted page view in Web Analytics.
 *
 *   npm run test:load                                   # http://localhost:3000, 30 s, 16 workers
 *   API_URL=http://localhost:3100 DURATION_S=60 CONCURRENCY=32 npm run test:load
 *
 * Uses a fresh account and project each run, so it never touches real data. Exits non-zero if
 * a threshold below is missed. The API's own rate limit (RATE_LIMIT_RPM) applies: 429s are
 * reported separately and are not failures, but keep the limit above the load you send if you
 * want to measure throughput rather than the limiter.
 *
 * Needs no dependencies (Node 20+ fetch).
 */

const API_URL = process.env.API_URL ?? 'http://localhost:3000';
const DURATION_S = Number(process.env.DURATION_S ?? 30);
const CONCURRENCY = Number(process.env.CONCURRENCY ?? 16);
const BATCH = Number(process.env.BATCH ?? 50);
const SETTLE_TIMEOUT_S = Number(process.env.SETTLE_TIMEOUT_S ?? 120);

/** Pass/fail limits. Latencies are for the API's response, not end-to-end processing. */
const THRESHOLDS = {
  serverErrorRate: 0, // 5xx responses / all responses
  networkErrors: 0,
  ingestP95Ms: Number(process.env.MAX_INGEST_P95_MS ?? 500),
  rumP95Ms: Number(process.env.MAX_RUM_P95_MS ?? 500),
  readP95Ms: Number(process.env.MAX_READ_P95_MS ?? 1500),
  lostLogs: 0,
  lostPageViews: 0,
};

const pick = (list) => list[Math.floor(Math.random() * list.length)];
const ENDPOINTS = ['/api/products/:id', '/api/products', '/api/search', '/api/cart/items', '/api/checkout', '/health'];
const METHODS = ['GET', 'GET', 'GET', 'POST', 'PUT', 'DELETE'];

async function call(method, path, { token, apiKey, rumKey, body, headers = {} } = {}) {
  const started = performance.now();
  try {
    const res = await fetch(`${API_URL}/api/v1${path}`, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(apiKey ? { 'x-api-key': apiKey } : {}),
        ...(rumKey ? { 'x-rum-key': rumKey } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, ms: performance.now() - started, json: text ? JSON.parse(text) : null };
  } catch (error) {
    return { status: 0, ms: performance.now() - started, error: String(error) };
  }
}

class Stats {
  constructor(name) {
    this.name = name;
    this.latencies = [];
    this.statuses = new Map();
  }
  add(res) {
    this.latencies.push(res.ms);
    this.statuses.set(res.status, (this.statuses.get(res.status) ?? 0) + 1);
  }
  count(predicate) {
    let n = 0;
    for (const [status, c] of this.statuses) if (predicate(status)) n += c;
    return n;
  }
  percentile(p) {
    if (!this.latencies.length) return 0;
    const sorted = [...this.latencies].sort((a, b) => a - b);
    return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
  }
  row() {
    return {
      scenario: this.name,
      requests: this.latencies.length,
      'req/s': +(this.latencies.length / DURATION_S).toFixed(1),
      p50: Math.round(this.percentile(50)),
      p95: Math.round(this.percentile(95)),
      p99: Math.round(this.percentile(99)),
      ok: this.count((s) => s >= 200 && s < 300),
      429: this.count((s) => s === 429),
      '4xx': this.count((s) => s >= 400 && s < 500 && s !== 429),
      '5xx': this.count((s) => s >= 500),
      'network errors': this.count((s) => s === 0),
    };
  }
}

async function setup() {
  const email = `load-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.test`;
  const reg = await call('POST', '/auth/register', { body: { email, password: 'load-test-password-1', name: 'Load Test' } });
  if (reg.status !== 201) throw new Error(`register: HTTP ${reg.status} ${JSON.stringify(reg.json)}`);
  const token = reg.json.data.accessToken;
  const projects = await call('GET', '/projects', { token });
  const projectId = projects.json.data.projects[0].id;
  const key = await call('POST', '/keys', { token, body: { projectId, label: 'load test' } });
  const rum = await call('POST', '/keys/rum', { token, body: { projectId, label: 'load test', allowedOrigins: [] } });
  if (key.status !== 201 || rum.status !== 201) throw new Error('could not create keys');
  return { token, projectId, apiKey: key.json.data.plaintextKey, rumKey: rum.json.data.key };
}

async function main() {
  const health = await fetch(`${API_URL}/health`).catch(() => null);
  if (!health?.ok) throw new Error(`API not reachable at ${API_URL}`);
  const ctx = await setup();
  console.log(`Load test against ${API_URL}: ${DURATION_S}s, ${CONCURRENCY} workers, ${BATCH} logs per ingest batch`);
  console.log(`Project ${ctx.projectId}`);

  const ingest = new Stats('ingest (batches)');
  const rum = new Stats('browser analytics');
  const reads = new Stats('dashboard reads');
  const readsByPath = new Map();
  let acceptedLogs = 0;
  let acceptedPageViews = 0;
  const startedAt = new Date();
  const deadline = Date.now() + DURATION_S * 1000;

  const readPaths = [
    `/metrics/overview?projectId=${ctx.projectId}&timeframe=1h`,
    `/logs?projectId=${ctx.projectId}&limit=50`,
    `/logs?projectId=${ctx.projectId}&statusClass=error&limit=30`,
    `/traces?projectId=${ctx.projectId}&limit=20`,
    `/insights?projectId=${ctx.projectId}`,
    `/rum/overview?projectId=${ctx.projectId}&timeframe=24h`,
  ];

  // Each worker mixes the three kinds of traffic: mostly ingest, like a real deployment.
  const worker = async (id) => {
    let n = 0;
    while (Date.now() < deadline) {
      n++;
      const roll = Math.random();
      if (roll < 0.6) {
        const logs = Array.from({ length: BATCH }, () => ({
          method: pick(METHODS),
          endpoint: pick(ENDPOINTS),
          statusCode: Math.random() < 0.03 ? 500 : 200,
          latencyMs: Math.round(20 + Math.random() * 300),
          ip: `198.51.100.${(id % 250) + 1}`,
          userAgent: 'load-test',
          timestamp: new Date().toISOString(),
        }));
        const res = await call('POST', '/ingest', {
          apiKey: ctx.apiKey,
          body: { sdkVersion: '9.9.9', logs },
          headers: { 'x-idempotency-key': `load-${id}-${n}-${Date.now()}` },
        });
        ingest.add(res);
        if (res.status === 202) acceptedLogs += logs.length;
      } else if (roll < 0.85) {
        const events = Array.from({ length: 10 }, (_, i) => ({
          type: i % 3 === 0 ? 'web_vital' : 'page_view',
          path: pick(['/', '/pricing', '/docs', '/blog/post']),
          timestamp: new Date().toISOString(),
          sessionId: `w${id}-s${n}`,
          ttfbMs: 120,
          fcpMs: 900,
          lcpMs: 1800,
        }));
        const res = await call('POST', '/rum', {
          rumKey: ctx.rumKey,
          body: { events },
          headers: { 'x-idempotency-key': `load-rum-${id}-${n}-${Date.now()}`, 'user-agent': `load-test-${id}` },
        });
        rum.add(res);
        if (res.status === 202) acceptedPageViews += events.filter((e) => e.type === 'page_view').length;
      } else {
        const path = pick(readPaths);
        const res = await call('GET', path, { token: ctx.token });
        reads.add(res);
        const name = path.split('?')[0] + (path.includes('statusClass') ? ' (errors)' : '');
        if (!readsByPath.has(name)) readsByPath.set(name, new Stats(name));
        readsByPath.get(name).add(res);
      }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, (_, i) => worker(i)));
  console.table([ingest.row(), rum.row(), reads.row()]);
  console.table(
    [...readsByPath.values()].map((s) => ({
      read: s.name,
      requests: s.latencies.length,
      p50: Math.round(s.percentile(50)),
      p95: Math.round(s.percentile(95)),
    })),
  );

  // Data integrity: wait for the queue and workers to catch up, then compare.
  console.log(`Accepted ${acceptedLogs} log entries and ${acceptedPageViews} page views; waiting for processing…`);
  const settleBy = Date.now() + SETTLE_TIMEOUT_S * 1000;
  let stored = { logs: -1, overview: -1, pageViews: -1 };
  const from = new Date(startedAt.getTime() - 60_000).toISOString();
  while (Date.now() < settleBy) {
    const [logs, overview, rumOverview] = await Promise.all([
      call('GET', `/logs?projectId=${ctx.projectId}&from=${encodeURIComponent(from)}&limit=1`, { token: ctx.token }),
      call('GET', `/metrics/overview?projectId=${ctx.projectId}&timeframe=1h`, { token: ctx.token }),
      call('GET', `/rum/overview?projectId=${ctx.projectId}&timeframe=24h`, { token: ctx.token }),
    ]);
    stored = {
      logs: logs.json?.data?.total ?? -1,
      overview: overview.json?.data?.summary?.totalRequests ?? -1,
      pageViews: Number(rumOverview.json?.data?.data?.page_views ?? -1),
    };
    if (stored.logs >= acceptedLogs && stored.overview >= acceptedLogs && stored.pageViews >= acceptedPageViews) break;
    await new Promise((r) => setTimeout(r, 2000));
  }
  const settleSeconds = Math.round((Date.now() - (settleBy - SETTLE_TIMEOUT_S * 1000)) / 1000);
  console.table([
    { data: 'request logs (Logs page)', accepted: acceptedLogs, stored: stored.logs },
    { data: 'request totals (Overview)', accepted: acceptedLogs, stored: stored.overview },
    { data: 'page views (Web Analytics)', accepted: acceptedPageViews, stored: stored.pageViews },
  ]);
  console.log(`Processing caught up ${settleSeconds}s after the load stopped`);

  const all = [ingest, rum, reads];
  const total = all.reduce((n, s) => n + s.latencies.length, 0);
  const checks = [
    ['no 5xx responses', all.reduce((n, s) => n + s.count((x) => x >= 500), 0) / Math.max(total, 1) <= THRESHOLDS.serverErrorRate],
    ['no network errors', all.reduce((n, s) => n + s.count((x) => x === 0), 0) <= THRESHOLDS.networkErrors],
    ['no unexpected 4xx', all.reduce((n, s) => n + s.count((x) => x >= 400 && x < 500 && x !== 429), 0) === 0],
    [`ingest p95 ≤ ${THRESHOLDS.ingestP95Ms} ms`, ingest.percentile(95) <= THRESHOLDS.ingestP95Ms],
    [`browser analytics p95 ≤ ${THRESHOLDS.rumP95Ms} ms`, rum.percentile(95) <= THRESHOLDS.rumP95Ms],
    [`dashboard reads p95 ≤ ${THRESHOLDS.readP95Ms} ms`, reads.percentile(95) <= THRESHOLDS.readP95Ms],
    ['every accepted log is stored (no loss, no duplicates)', stored.logs === acceptedLogs],
    ['Overview totals match what was accepted', stored.overview === acceptedLogs],
    ['every accepted page view is counted', stored.pageViews === acceptedPageViews],
    ['some traffic was accepted', acceptedLogs > 0 && acceptedPageViews > 0],
  ];
  for (const [name, ok] of checks) console.log(`${ok ? '✓' : '✗'} ${name}`);
  const failed = checks.filter(([, ok]) => !ok).length;
  if (failed) {
    console.error(`${failed} check(s) failed`);
    process.exit(1);
  }
  console.log('Load test passed');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
