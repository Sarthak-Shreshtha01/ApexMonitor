import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { appWith, FakeRedis, PROJECT_A, PROJECT_B, project } from '../../helpers/fakes';

const redis = new FakeRedis();
vi.mock('@infrastructure/redis', () => ({ getRedis: () => redis }));
const pgQuery = vi.fn();
vi.mock('@infrastructure/db/postgres', () => ({ getPg: () => ({ query: pgQuery }) }));
const aggregate = vi.fn();
vi.mock('@modules/logs/logs.schema', () => ({
  ApiLog: { aggregate: (...args: unknown[]) => ({ option: () => aggregate(...args) }) },
}));
const listProjects = vi.fn();
vi.mock('@modules/users/user.service', () => ({
  UserService: class {
    listProjects = listProjects;
  },
}));

const { ExplorerRepository, LATENCY_BUCKETS_MS } = await import('@modules/metrics/explorer.repository');
const { AuditLogService } = await import('@shared/services/audit-log.service');
const { metricsRouter } = await import('@modules/metrics/metrics.router');
const { projectsRouter } = await import('@modules/projects/projects.router');
const { signAccessToken } = await import('@shared/auth/tokens');

const app = appWith((a) => {
  a.use('/metrics', metricsRouter);
  a.use('/projects', projectsRouter);
});
const auth = { authorization: `Bearer ${signAccessToken({ id: 'usr_1', email: 'u@example.test' })}` };

beforeEach(() => {
  redis.store.clear();
  pgQuery.mockReset();
  aggregate.mockReset();
  listProjects.mockResolvedValue([project(PROJECT_A, 'owner'), project('proj_dddddddddddddddddddddddd', 'developer')]);
});

const facets = {
  statusCodes: [
    { _id: 200, count: 3 },
    { _id: 502, count: 1 },
  ],
  latency: [
    { _id: 25, count: 2 },
    { _id: 100, count: 1 },
    { _id: 'over', count: 1 },
  ],
  slowest: [{ reqId: 'r1', statusCode: 502, latencyMs: 12000.456, timestamp: '2026-12-15T10:00:00Z', ip: 'h1', region: 'IN' }],
  recentErrors: [{ reqId: 'r1', statusCode: 502, latencyMs: 12000, timestamp: '2026-12-15T10:00:00Z' }],
  clients: [{ _id: 'h1', requests: 4, errors: 1, avgLatency: 30.333 }],
  userAgents: [{ _id: null, requests: 4, errors: 0, avgLatency: 1 }],
  regions: [{ _id: 'IN', requests: 4, errors: 2, avgLatency: 10 }],
};

describe('ExplorerRepository.getEndpoint', () => {
  it('splits current/previous windows and maps the Mongo facets', async () => {
    pgQuery
      .mockResolvedValueOnce({
        rows: [
          { current: true, requests: 4, errors: 1, p50: 20.123, p95: 90, p99: 120, avg: 40, satisfied: 2, tolerating: 2 },
          { current: false, requests: 2, errors: 0, p50: 10, p95: 20, p99: 30, avg: 12, satisfied: 2, tolerating: 0 },
        ],
      })
      .mockResolvedValueOnce({ rows: [{ bucket: '2026-12-15T10:00:00Z', requests: 4, errors: 1, p50: 20, p95: 90, p99: 120 }] });
    aggregate.mockResolvedValueOnce([facets]);

    const d = await new ExplorerRepository().getEndpoint({ projectId: PROJECT_A, timeframe: '1h', method: 'POST', endpoint: '/pay' });
    expect(d.summary).toMatchObject({ requests: 4, errors: 1, errorRate: 25, p50: 20.12, apdex: 0.75, requestsPerMinute: 0.0667 });
    expect(d.previous).toMatchObject({ requests: 2, errorRate: 0, apdex: 1 });
    expect(d.series).toEqual([{ bucket: '2026-12-15T10:00:00Z', requests: 4, errors: 1, p50: 20, p95: 90, p99: 120 }]);
    expect(d.statusCodes).toEqual([
      { statusCode: 200, count: 3, share: 75 },
      { statusCode: 502, count: 1, share: 25 },
    ]);
    expect(d.latencyDistribution).toHaveLength(LATENCY_BUCKETS_MS.length);
    expect(d.latencyDistribution.find((b) => b.fromMs === 25)?.count).toBe(2);
    expect(d.latencyDistribution.at(-1)).toEqual({ fromMs: 10000, toMs: null, count: 1 });
    expect(d.slowest[0]).toMatchObject({ reqId: 'r1', latencyMs: 12000.46, timestamp: '2026-12-15T10:00:00.000Z', region: 'IN' });
    expect(d.recentErrors[0]).toMatchObject({ ip: '', region: 'XX' });
    expect(d.clients[0]).toEqual({ ip: 'h1', requests: 4, errorRate: 25, avgLatency: 30.33 });
    expect(d.userAgents[0].userAgent).toBe('');
    expect(d.regions[0].errorRate).toBe(50);
    // Every SQL query is parameterised on the project.
    expect(pgQuery.mock.calls.every(([, params]) => params[0] === PROJECT_A)).toBe(true);
  });

  it('no traffic: zeros, Apdex 1 and empty breakdowns', async () => {
    pgQuery.mockResolvedValue({ rows: [] });
    aggregate.mockResolvedValueOnce([]);
    const d = await new ExplorerRepository().getEndpoint({ projectId: PROJECT_A, timeframe: '24h', method: 'GET', endpoint: '/' });
    expect(d.summary).toMatchObject({ requests: 0, errorRate: 0, apdex: 1 });
    expect(d.statusCodes).toEqual([]);
    expect(d.latencyDistribution.every((b) => b.count === 0)).toBe(true);
  });
});

describe('ExplorerRepository.getErrorGroups', () => {
  it('groups, rates against traffic, trend bins and the "new" flag', async () => {
    const now = new Date();
    const hour = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), now.getUTCHours()));
    aggregate
      .mockResolvedValueOnce([
        { _id: { method: 'POST', endpoint: '/pay', statusCode: 502 }, count: 3, previousCount: 0, firstSeen: hour, lastSeen: now },
        { _id: { method: 'GET', endpoint: '/x', statusCode: 404 }, count: 1, previousCount: 5, firstSeen: null, lastSeen: now },
      ])
      .mockResolvedValueOnce([{ _id: { method: 'POST', endpoint: '/pay', statusCode: 502, t: hour }, n: 3 }]);
    pgQuery.mockResolvedValueOnce({ rows: [{ method: 'POST', endpoint: '/pay', requests: 6 }] });

    const d = await new ExplorerRepository().getErrorGroups({ projectId: PROJECT_A, timeframe: '6h' });
    expect(d).toMatchObject({ timeframe: '6h', totalErrors: 4, binHours: 1 });
    const [pay, x] = d.groups;
    expect(pay).toMatchObject({ statusCode: 502, count: 3, share: 75, errorRate: 50, isNew: true, firstSeen: hour.toISOString() });
    expect(pay.trend.reduce((a, b) => a + b, 0)).toBe(3);
    expect(pay.trend.at(-1)).toBe(3);
    expect(x).toMatchObject({ errorRate: null, isNew: false, firstSeen: null, trend: [] });
  });

  it('bins by day for long timeframes', async () => {
    aggregate.mockResolvedValue([]);
    pgQuery.mockResolvedValueOnce({ rows: [] });
    expect(await new ExplorerRepository().getErrorGroups({ projectId: PROJECT_A, timeframe: '7d' })).toEqual({
      timeframe: '7d',
      totalErrors: 0,
      binHours: 24,
      groups: [],
    });
  });
});

describe('AuditLogService.listForProject', () => {
  const row = (id: number, actor = true) => ({
    id: String(id),
    action: 'key.created',
    resource_type: 'api_key',
    resource_id: '1',
    metadata: null,
    ip_address: null,
    created_at: '2026-12-15T10:00:00Z',
    actor_id: actor ? 'usr_1' : null,
    actor_name: 'Ada',
    actor_email: 'a@example.test',
  });

  it('pages by id with one extra row to know if there is more', async () => {
    pgQuery.mockResolvedValueOnce({ rows: [row(9), row(8), row(7, false)] });
    const page = await new AuditLogService().listForProject(PROJECT_A, { limit: 2 });
    expect(page.nextBefore).toBe(8);
    expect(page.events.map((e) => e.id)).toEqual([9, 8]);
    expect(page.events[0]).toMatchObject({ metadata: {}, actor: { id: 'usr_1', name: 'Ada' }, createdAt: '2026-12-15T10:00:00.000Z' });
    expect(pgQuery.mock.calls[0][1]).toEqual([PROJECT_A, null, 3]);
    expect(pgQuery.mock.calls[0][0]).toContain("NOT LIKE '%\\_listed'");
  });

  it('last page: no cursor; a system event has no actor', async () => {
    pgQuery.mockResolvedValueOnce({ rows: [row(3, false)] });
    const page = await new AuditLogService().listForProject(PROJECT_A, { before: 4, limit: 2 });
    expect(page).toMatchObject({ nextBefore: null, events: [{ id: 3, actor: null }] });
    expect(pgQuery.mock.calls[0][1]).toEqual([PROJECT_A, 4, 3]);
  });
});

describe('explorer routes', () => {
  const endpointUrl = (projectId: string, extra = '') => `/metrics/endpoint?projectId=${projectId}&method=post&endpoint=/pay${extra}`;

  it('GET /metrics/endpoint accepts any method case and caches per project', async () => {
    pgQuery.mockResolvedValue({ rows: [] });
    aggregate.mockResolvedValue([]);
    const first = await request(await app)
      .get(endpointUrl(PROJECT_A))
      .set(auth);
    expect(first.status).toBe(200);
    expect(first.body.data).toMatchObject({ method: 'POST', endpoint: '/pay', timeframe: '24h' });
    expect([...redis.store.keys()]).toContain(`metrics:${PROJECT_A}:endpoint:24h:POST:/pay`);
    const calls = aggregate.mock.calls.length;
    expect(
      (
        await request(await app)
          .get(endpointUrl(PROJECT_A))
          .set(auth)
      ).status,
    ).toBe(200);
    expect(aggregate.mock.calls.length).toBe(calls); // served from the cache
  });

  it('GET /metrics/errors returns groups for members only', async () => {
    aggregate.mockResolvedValue([]);
    pgQuery.mockResolvedValue({ rows: [] });
    const ok = await request(await app)
      .get(`/metrics/errors?projectId=${PROJECT_A}&timeframe=1h`)
      .set(auth);
    expect(ok.status).toBe(200);
    expect(ok.body.data).toMatchObject({ timeframe: '1h', groups: [] });
    expect(
      (
        await request(await app)
          .get(`/metrics/errors?projectId=${PROJECT_B}`)
          .set(auth)
      ).status,
    ).toBe(403);
  });

  it.each([
    ['an unknown method', endpointUrl(PROJECT_A, '&method=BREW').replace('method=post&', '')],
    ['no endpoint', `/metrics/endpoint?projectId=${PROJECT_A}&method=GET`],
    ['an unknown timeframe', endpointUrl(PROJECT_A, '&timeframe=9y')],
  ])('400 for %s', async (_label, url) => {
    expect(
      (
        await request(await app)
          .get(url)
          .set(auth)
      ).status,
    ).toBe(400);
  });

  it('401 without a token, 403 for another tenant', async () => {
    expect((await request(await app).get(endpointUrl(PROJECT_A))).status).toBe(401);
    expect(
      (
        await request(await app)
          .get(endpointUrl(PROJECT_B))
          .set(auth)
      ).status,
    ).toBe(403);
  });

  it('GET /projects/:id/activity: owners only', async () => {
    pgQuery.mockResolvedValue({ rows: [] });
    const ok = await request(await app)
      .get(`/projects/${PROJECT_A}/activity?limit=10`)
      .set(auth);
    expect(ok.status).toBe(200);
    expect(ok.body.data).toEqual({ events: [], nextBefore: null });
    expect(
      (
        await request(await app)
          .get(`/projects/proj_dddddddddddddddddddddddd/activity`)
          .set(auth)
      ).status,
    ).toBe(403);
    expect(
      (
        await request(await app)
          .get(`/projects/${PROJECT_A}/activity?limit=500`)
          .set(auth)
      ).status,
    ).toBe(400);
  });
});
