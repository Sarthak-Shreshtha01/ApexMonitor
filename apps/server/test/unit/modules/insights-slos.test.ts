import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { appWith, FakeChannel, FakeRedis, PROJECT_A, PROJECT_B, project, fakeRabbit } from '../../helpers/fakes';

const redis = new FakeRedis();
const channel = new FakeChannel();
vi.mock('@infrastructure/redis', () => ({ getRedis: () => redis }));
vi.mock('@infrastructure/rabbitmq', async (importOriginal) => ({ ...(await importOriginal<object>()), ...fakeRabbit(channel) }));
const pgQuery = vi.fn();
vi.mock('@infrastructure/db/postgres', () => ({ getPg: () => ({ query: pgQuery }) }));
const rumAggregate = vi.fn();
vi.mock('@modules/rum/rum.schema', () => ({
  RumRawEvent: { aggregate: (...args: unknown[]) => ({ option: () => rumAggregate(...args) }) },
}));
const recordSafe = vi.fn(async () => undefined);
vi.mock('@shared/services/audit-log.service', () => ({ auditLogService: { recordSafe } }));
const listProjects = vi.fn();
vi.mock('@modules/users/user.service', () => ({
  UserService: class {
    listProjects = listProjects;
  },
}));

const { ExplorerRepository, foldHistogram, HEATMAP_BANDS_MS } = await import('@modules/metrics/explorer.repository');
const { RumInsightsRepository, experienceScore, countryTrend } = await import('@modules/rum/rum-insights.repository');
const { metricsRouter } = await import('@modules/metrics/metrics.router');
const { rumRouter } = await import('@modules/rum');
const { slosRouter } = await import('@modules/slos/slo.router');
const { signAccessToken } = await import('@shared/auth/tokens');

const app = appWith((a) => {
  a.use('/metrics', metricsRouter);
  a.use('/rum', rumRouter);
  a.use('/slos', slosRouter);
});
const auth = { authorization: `Bearer ${signAccessToken({ id: 'usr_1', email: 'u@example.test' })}` };

beforeEach(() => {
  redis.store.clear();
  pgQuery.mockReset();
  rumAggregate.mockReset();
  recordSafe.mockClear();
  listProjects.mockResolvedValue([project(PROJECT_A, 'developer')]);
});

describe('foldHistogram', () => {
  it('puts each histogram bucket into the first band that holds its upper edge', () => {
    const hist: number[] = [];
    hist[0] = 2; // ≤ 1ms
    hist[24] = 3; // ≤ 9.85ms
    hist[25] = 4; // ≤ 10.8ms → 25ms band
    hist[139] = 1; // far beyond 10s
    const bands = foldHistogram(hist);
    expect(bands).toHaveLength(HEATMAP_BANDS_MS.length + 1);
    expect(bands[0]).toBe(5);
    expect(bands[1]).toBe(4);
    expect(bands.at(-1)).toBe(1);
    expect(foldHistogram(null).every((n) => n === 0)).toBe(true);
  });
});

describe('ExplorerRepository.getEndpointsCompare', () => {
  it('pairs current and previous windows per endpoint, busiest first', async () => {
    const row = (method: string, endpoint: string, current: boolean, requests: number, errors = 0) => ({
      method,
      endpoint,
      current,
      requests,
      errors,
      p50: 10,
      p95: 20,
      p99: 30,
      avg: 12,
      satisfied: requests,
      tolerating: 0,
    });
    pgQuery.mockResolvedValueOnce({
      rows: [row('GET', '/a', true, 10), row('GET', '/a', false, 20, 2), row('POST', '/b', true, 50), row('GET', '/gone', false, 5)],
    });
    const d = await new ExplorerRepository().getEndpointsCompare({ projectId: PROJECT_A, timeframe: '1h', limit: 2 });
    expect(d.endpoints.map((e) => `${e.method} ${e.endpoint}`)).toEqual(['POST /b', 'GET /a']);
    expect(d.endpoints[1].previous).toMatchObject({ requests: 20, errors: 2, errorRate: 10 });
    expect(d.endpoints[0].previous.requests).toBe(0);
  });
});

describe('RumInsightsRepository.get', () => {
  it('maps the facets into vitals, score, routes and engagement', async () => {
    rumAggregate.mockResolvedValueOnce([
      {
        vitals: [
          {
            lcpP75: [3000],
            lcpN: 10,
            lcpGood: 5,
            lcpPoor: 2,
            fcpP75: [1000],
            fcpN: 10,
            fcpGood: 10,
            fcpPoor: 0,
            ttfbP75: [300],
            ttfbN: 10,
            ttfbGood: 10,
            ttfbPoor: 0,
          },
        ],
        trend: [{ _id: new Date('2026-12-15T10:00:00Z'), lcp: [3000], fcp: [1000], ttfb: [300], samples: 10 }],
        routes: [{ _id: '/', samples: 10, lcpP75: [3000], fcpP75: [1000], ttfbP75: [300], lcpPoor: 2 }],
        routeViews: [{ _id: '/', views: 12 }],
        devices: [{ _id: 'mobile', samples: 10, lcpP75: [3000], fcpP75: [1000], ttfbP75: [300], lcpPoor: 2 }],
        countries: [{ _id: null, samples: 10, lcpP75: [3000], fcpP75: [1000], ttfbP75: [300], lcpPoor: 0 }],
        os: [{ _id: 'iOS', views: 12 }],
        sessions: [
          { _id: true, sessions: 4, pageViews: 12, bounces: 1, durationMs: 90_000 },
          { _id: false, sessions: 2, pageViews: 2, bounces: 2, durationMs: 0 },
        ],
        visitors: [{ _id: true, visitors: 3 }],
        audienceCountries: [{ _id: 'IN', views: 8, visitors: 2, sessions: 3 }],
        countryTrend: [{ _id: { b: new Date('2026-12-15T10:00:00Z'), c: 'IN' }, views: 8 }],
        entryPages: [{ _id: '/', sessions: 3 }],
        exitPages: [{ _id: '/cart', sessions: 2 }],
        hourOfDay: [{ _id: 10, views: 12 }],
      },
    ]);
    const d = await new RumInsightsRepository().get({ projectId: PROJECT_A, timeframe: '24h' });
    expect(d.vitals.lcp).toEqual({ p75: 3000, samples: 10, good: 5, needsImprovement: 3, poor: 2 });
    expect(d.engagement).toEqual({ pageViews: 12, visitors: 3, sessions: 4, bounceRate: 25, pagesPerSession: 3, medianSessionSeconds: 90 });
    expect(d.previous).toMatchObject({ sessions: 2, bounceRate: 100 });
    expect(d.routes[0]).toMatchObject({ path: '/', views: 12, lcpP75: 3000, poorLcpShare: 20 });
    expect(d.countries[0]).toMatchObject({ samples: 10 });
    expect(d.os).toEqual([{ os: 'iOS', views: 12 }]);
    expect(d.audienceCountries).toEqual([{ country: 'IN', views: 8, visitors: 2, sessions: 3 }]);
    expect(d.countryTrend).toEqual({ countries: ['IN'], points: [{ bucket: '2026-12-15T10:00:00.000Z', IN: 8, other: 0 }] });
    expect(d.entryPages).toEqual([{ path: '/', sessions: 3 }]);
    expect(d.exitPages).toEqual([{ path: '/cart', sessions: 2 }]);
    expect(d.hourOfDay).toHaveLength(24);
    expect(d.hourOfDay[10]).toBe(12);
    expect(d.hourOfDay[11]).toBe(0);
    expect(d.score).toBe(experienceScore(d.vitals));
    expect(d.score).toBeGreaterThan(70);
  });

  it('7d has no previous window (raw events are kept 7 days); empty facets give zeros', async () => {
    rumAggregate.mockResolvedValueOnce([{}]);
    const d = await new RumInsightsRepository().get({ projectId: PROJECT_A, timeframe: '7d' });
    expect(d.previous).toBeNull();
    expect(d.score).toBeNull();
    expect(d.engagement.pageViews).toBe(0);
  });
});

describe('countryTrend', () => {
  const at = (h: number) => new Date(Date.UTC(2026, 11, 15, h));
  it('keeps the busiest countries as series, sums the rest (and unknown locations) as other, oldest bin first', () => {
    const t = countryTrend(
      [
        { _id: { b: at(11), c: 'US' }, views: 5 },
        { _id: { b: at(10), c: 'IN' }, views: 9 },
        { _id: { b: at(10), c: 'XX' }, views: 50 },
        { _id: { b: at(10), c: 'DE' }, views: 2 },
        { _id: { b: at(11), c: 'IN' }, views: 1 },
        { _id: { b: at(11), c: 'FR' }, views: 2 },
      ],
      2,
    );
    expect(t.countries).toEqual(['IN', 'US']);
    expect(t.points).toEqual([
      { bucket: at(10).toISOString(), IN: 9, US: 0, other: 52 },
      { bucket: at(11).toISOString(), IN: 1, US: 5, other: 2 },
    ]);
  });
  it('ties rank alphabetically; no rows give no series', () => {
    expect(
      countryTrend(
        [
          { _id: { b: at(1), c: 'BR' }, views: 1 },
          { _id: { b: at(1), c: 'AU' }, views: 1 },
        ],
        1,
      ).countries,
    ).toEqual(['AU']);
    expect(countryTrend([], 5)).toEqual({ countries: [], points: [] });
  });
});

describe('routes', () => {
  it('GET /metrics/endpoints and /metrics/heatmap answer members and cache', async () => {
    pgQuery.mockResolvedValue({ rows: [] });
    const a = await request(await app)
      .get(`/metrics/endpoints?projectId=${PROJECT_A}&timeframe=6h`)
      .set(auth);
    expect(a.status).toBe(200);
    expect(a.body.data).toEqual({ timeframe: '6h', endpoints: [] });
    pgQuery.mockResolvedValue({ rows: [{ bucket: '2026-12-15T10:00:00Z', hist: [5], requests: 5 }] });
    const h = await request(await app)
      .get(`/metrics/heatmap?projectId=${PROJECT_A}&method=get&endpoint=/a`)
      .set(auth);
    expect(h.status).toBe(200);
    expect(h.body.data.hours[0]).toMatchObject({ requests: 5, counts: [5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] });
    expect([...redis.store.keys()].some((k) => k.startsWith(`metrics:${PROJECT_A}:heatmap:24h`))).toBe(true);
    expect(
      (
        await request(await app)
          .get(`/metrics/heatmap?projectId=${PROJECT_B}`)
          .set(auth)
      ).status,
    ).toBe(403);
  });

  it('GET /rum/insights validates the timeframe and caches', async () => {
    rumAggregate.mockResolvedValue([{}]);
    expect(
      (
        await request(await app)
          .get(`/rum/insights?projectId=${PROJECT_A}&timeframe=30d`)
          .set(auth)
      ).status,
    ).toBe(400);
    const ok = await request(await app)
      .get(`/rum/insights?projectId=${PROJECT_A}`)
      .set(auth);
    expect(ok.status).toBe(200);
    await request(await app)
      .get(`/rum/insights?projectId=${PROJECT_A}`)
      .set(auth);
    expect(rumAggregate).toHaveBeenCalledTimes(1);
  });

  const sloRow = (over: Record<string, unknown> = {}) => ({
    id: 7,
    project_id: PROJECT_A,
    name: 'Pay',
    kind: 'availability',
    method: 'POST',
    endpoint: '/pay',
    target: 99,
    threshold_ms: null,
    window_days: 30,
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
    ...over,
  });
  const statusRows = [
    { rows: [{ w_total: 100, w_errors: 1, h6_total: 10, h6_errors: 0, h1_total: 2, h1_errors: 0 }] },
    { rows: [{ day: '2026-12-15T00:00:00Z', total: 100, errors: 1, hist: null }] },
  ];

  it('SLO lifecycle: list with status, create (audited), update, delete', async () => {
    pgQuery
      .mockResolvedValueOnce({ rows: [sloRow()] })
      .mockResolvedValueOnce(statusRows[0])
      .mockResolvedValueOnce(statusRows[1]);
    const list = await request(await app)
      .get(`/slos?projectId=${PROJECT_A}`)
      .set(auth);
    expect(list.status).toBe(200);
    expect(list.body.data.slos[0]).toMatchObject({ id: 7, name: 'Pay', status: { sli: 99, budgetRemaining: 0, state: 'breached' } });

    pgQuery
      .mockResolvedValueOnce({ rows: [{ n: 0 }] })
      .mockResolvedValueOnce({ rows: [sloRow({ kind: 'latency', threshold_ms: 300 })] })
      .mockResolvedValueOnce({ rows: [{ w_total: 0 }] })
      .mockResolvedValueOnce({ rows: [] });
    const created = await request(await app)
      .post('/slos')
      .set(auth)
      .send({ projectId: PROJECT_A, name: 'Pay', kind: 'latency', target: 99, thresholdMs: 300 });
    expect(created.status).toBe(201);
    expect(created.body.data.slo.status.state).toBe('no_data');
    expect(recordSafe).toHaveBeenCalledWith(expect.objectContaining({ action: 'slo.created', projectId: PROJECT_A, resourceId: '7' }));

    pgQuery.mockResolvedValueOnce({ rows: [{ n: 50 }] });
    expect(
      (
        await request(await app)
          .post('/slos')
          .set(auth)
          .send({ projectId: PROJECT_A, name: 'x', kind: 'availability', target: 99 })
      ).status,
    ).toBe(409);

    // A threshold on an availability objective is refused before any write.
    pgQuery.mockResolvedValueOnce({ rows: [sloRow()] });
    expect(
      (
        await request(await app)
          .patch(`/slos/7?projectId=${PROJECT_A}`)
          .set(auth)
          .send({ thresholdMs: 100 })
      ).status,
    ).toBe(400);

    pgQuery
      .mockResolvedValueOnce({ rows: [sloRow()] })
      .mockResolvedValueOnce({ rows: [sloRow({ name: 'Renamed' })] })
      .mockResolvedValueOnce(statusRows[0])
      .mockResolvedValueOnce(statusRows[1]);
    const patched = await request(await app)
      .patch(`/slos/7?projectId=${PROJECT_A}`)
      .set(auth)
      .send({ name: 'Renamed' });
    expect(patched.status).toBe(200);
    expect(pgQuery.mock.calls.at(-3)?.[1]).toEqual([PROJECT_A, 7, 'Renamed']);

    pgQuery.mockResolvedValueOnce({ rows: [] });
    expect(
      (
        await request(await app)
          .patch(`/slos/8?projectId=${PROJECT_A}`)
          .set(auth)
          .send({ name: 'x' })
      ).status,
    ).toBe(404);

    pgQuery.mockResolvedValueOnce({ rows: [sloRow()] });
    expect(
      (
        await request(await app)
          .delete(`/slos/7?projectId=${PROJECT_A}`)
          .set(auth)
      ).body.data,
    ).toEqual({ deleted: true });
    pgQuery.mockResolvedValueOnce({ rows: [] });
    expect(
      (
        await request(await app)
          .delete(`/slos/7?projectId=${PROJECT_A}`)
          .set(auth)
      ).status,
    ).toBe(404);
    expect(recordSafe.mock.calls.map((c) => (c as unknown as [{ action: string }])[0].action)).toEqual([
      'slo.created',
      'slo.updated',
      'slo.deleted',
    ]);
  });

  it('SLO routes: 403 for other tenants, 400 for bad bodies', async () => {
    expect(
      (
        await request(await app)
          .get(`/slos?projectId=${PROJECT_B}`)
          .set(auth)
      ).status,
    ).toBe(403);
    expect(
      (
        await request(await app)
          .post('/slos')
          .set(auth)
          .send({ projectId: PROJECT_A, name: 'x', kind: 'latency', target: 99 })
      ).status,
    ).toBe(400);
    expect(
      (
        await request(await app)
          .patch(`/slos/7?projectId=${PROJECT_A}`)
          .set(auth)
          .send({})
      ).status,
    ).toBe(400);
  });
});
