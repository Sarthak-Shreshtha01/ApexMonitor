import { beforeAll, describe, expect, it } from 'vitest';
import { api, createIngestKey, logEntry, mongoCount, pgQuery, registerTenant, Tenant, waitFor } from './harness';

// Endpoint detail, error groups and project activity, fed through the real ingest pipeline.
describe('explorer APIs (real stack)', () => {
  let t: Tenant;
  let other: Tenant;
  const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

  beforeAll(async () => {
    [t, other] = await Promise.all([registerTenant('explorer'), registerTenant('explorer-other')]);
    const { key } = await createIngestKey(t, 'explorer key');
    const logs = [
      logEntry({ endpoint: '/pay', method: 'POST', statusCode: 200, latencyMs: 40, timestamp: ago(1) }),
      logEntry({ endpoint: '/pay', method: 'POST', statusCode: 200, latencyMs: 120, timestamp: ago(2) }),
      logEntry({ endpoint: '/pay', method: 'POST', statusCode: 502, latencyMs: 3000, timestamp: ago(3) }),
      logEntry({ endpoint: '/pay', method: 'POST', statusCode: 502, latencyMs: 2000, timestamp: ago(4) }),
      logEntry({ endpoint: '/pay', method: 'GET', statusCode: 404, latencyMs: 5, timestamp: ago(5) }),
    ];
    expect((await api('POST', '/api/v1/ingest', { apiKey: key, body: { logs } })).status).toBe(202);
    await waitFor(async () => (await mongoCount('api_logs', { projectId: t.projectId })) === 5, { label: '5 raw logs' });
    await waitFor(
      async () =>
        Number(
          (await pgQuery('SELECT COALESCE(SUM(request_count),0) AS n FROM hourly_metrics WHERE project_id = $1', [t.projectId]))[0].n,
        ) === 5,
      { label: 'aggregates' },
    );
  });

  it('GET /metrics/endpoint: one method+path with its status codes, latency buckets and samples', async () => {
    const res = await api('GET', `/api/v1/metrics/endpoint?projectId=${t.projectId}&timeframe=24h&method=POST&endpoint=/pay`, {
      token: t.accessToken,
    });
    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(d.summary).toMatchObject({ requests: 4, errors: 2, errorRate: 50 });
    expect(d.previous.requests).toBe(0);
    expect(d.statusCodes.map((s: any) => [s.statusCode, s.count])).toEqual([
      [200, 2],
      [502, 2],
    ]);
    expect(d.latencyDistribution.reduce((n: number, b: any) => n + b.count, 0)).toBe(4);
    expect(d.slowest[0].latencyMs).toBe(3000);
    expect(d.recentErrors.every((e: any) => e.statusCode === 502)).toBe(true);
    // The GET on the same path is a different endpoint.
    expect(d.slowest.some((s: any) => s.statusCode === 404)).toBe(false);
  });

  it('GET /metrics/errors: failed requests grouped by endpoint and status, new ones flagged', async () => {
    const res = await api('GET', `/api/v1/metrics/errors?projectId=${t.projectId}&timeframe=24h`, { token: t.accessToken });
    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(d.totalErrors).toBe(3);
    const pay = d.groups.find((g: any) => g.method === 'POST' && g.statusCode === 502);
    expect(pay).toMatchObject({ endpoint: '/pay', count: 2, isNew: true, errorRate: 50 });
    expect(pay.trend.reduce((a: number, b: number) => a + b, 0)).toBe(2);
    expect(d.groups.find((g: any) => g.statusCode === 404)).toMatchObject({ method: 'GET', count: 1 });
  });

  it('GET /projects/:id/activity: the owner sees changes, newest first, without read noise', async () => {
    await api('GET', `/api/v1/projects/${t.projectId}/members`, { token: t.accessToken }); // audited as *_listed
    let events: any[] = [];
    await waitFor(
      async () => {
        const res = await api('GET', `/api/v1/projects/${t.projectId}/activity`, { token: t.accessToken });
        events = res.body.data?.events ?? [];
        return events.some((e) => e.action === 'key.created');
      },
      { label: 'key.created in activity' },
    );
    const key = events.find((e) => e.action === 'key.created');
    expect(key).toMatchObject({ metadata: { label: 'explorer key' }, actor: { id: t.userId } });
    expect(events.some((e) => e.action.endsWith('_listed'))).toBe(false);
    const ids = events.map((e) => e.id);
    expect([...ids].sort((a, b) => b - a)).toEqual(ids);
  });

  it("other tenants get 403 on someone else's project", async () => {
    const q = `projectId=${t.projectId}`;
    for (const path of [
      `/api/v1/metrics/endpoint?${q}&method=POST&endpoint=/pay`,
      `/api/v1/metrics/errors?${q}`,
      `/api/v1/metrics/endpoints?${q}`,
      `/api/v1/metrics/heatmap?${q}`,
      `/api/v1/rum/insights?${q}`,
      `/api/v1/slos?${q}`,
      `/api/v1/projects/${t.projectId}/activity`,
    ]) {
      expect((await api('GET', path, { token: other.accessToken })).status, path).toBe(403);
    }
  });

  it('rejects a bad method or timeframe with 400', async () => {
    const res = await api('GET', `/api/v1/metrics/endpoint?projectId=${t.projectId}&method=BREW&endpoint=/pay`, { token: t.accessToken });
    expect(res.status).toBe(400);
    expect((await api('GET', `/api/v1/metrics/errors?projectId=${t.projectId}&timeframe=9y`, { token: t.accessToken })).status).toBe(400);
  });

  it('GET /metrics/endpoints: each endpoint with this window and the one before', async () => {
    const res = await api('GET', `/api/v1/metrics/endpoints?projectId=${t.projectId}&timeframe=24h`, { token: t.accessToken });
    expect(res.status).toBe(200);
    const pay = res.body.data.endpoints.find((e: any) => e.method === 'POST' && e.endpoint === '/pay');
    expect(pay.current).toMatchObject({ requests: 4, errors: 2 });
    expect(pay.previous.requests).toBe(0);
    expect(res.body.data.endpoints[0].current.requests).toBeGreaterThanOrEqual(res.body.data.endpoints.at(-1).current.requests);
  });

  it('GET /metrics/heatmap: requests per hour folded into latency bands', async () => {
    const res = await api('GET', `/api/v1/metrics/heatmap?projectId=${t.projectId}&timeframe=24h&method=POST&endpoint=/pay`, {
      token: t.accessToken,
    });
    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(d.bandsMs).toHaveLength(10);
    const counts = d.hours.flatMap((h: any) => h.counts);
    expect(counts.reduce((a: number, b: number) => a + b, 0)).toBe(4);
    expect(d.hours.reduce((n: number, h: any) => n + h.requests, 0)).toBe(4);
  });

  it('GET /rum/insights answers with empty vitals when there are no page views', async () => {
    const res = await api('GET', `/api/v1/rum/insights?projectId=${t.projectId}&timeframe=24h`, { token: t.accessToken });
    expect(res.status).toBe(200);
    expect(res.body.data.engagement.pageViews).toBe(0);
    expect(res.body.data.vitals.lcp.samples).toBe(0);
  });

  it('SLOs: create, evaluate from hourly metrics (5xx only), update, delete, audited', async () => {
    expect(
      Number((await pgQuery('SELECT SUM(server_error_count) AS n FROM hourly_metrics WHERE project_id = $1', [t.projectId]))[0].n),
    ).toBe(2);
    const create = (body: object) => api('POST', '/api/v1/slos', { token: t.accessToken, body: { projectId: t.projectId, ...body } });
    const avail = await create({ name: 'Pay works', kind: 'availability', method: 'POST', endpoint: '/pay', target: 99, windowDays: 7 });
    expect(avail.status).toBe(201);
    // 2 of 4 POST /pay requests were 502s.
    expect(avail.body.data.slo.status).toMatchObject({ total: 4, bad: 2, sli: 50, state: 'breached' });

    // The whole project: the GET 404 is not a server error, so it counts as good.
    const all = await create({ name: 'Everything', kind: 'availability', target: 40, windowDays: 30 });
    expect(all.body.data.slo.status).toMatchObject({ total: 5, bad: 2, sli: 60, state: 'healthy' });

    const fast = await create({
      name: 'Pay fast',
      kind: 'latency',
      method: 'POST',
      endpoint: '/pay',
      target: 50,
      thresholdMs: 500,
      windowDays: 7,
    });
    expect(fast.body.data.slo.status).toMatchObject({ total: 4, bad: 2 });

    expect((await create({ name: 'x', kind: 'latency', target: 99 })).status).toBe(400);
    expect((await create({ name: 'x', kind: 'availability', target: 99, thresholdMs: 100 })).status).toBe(400);
    expect((await create({ name: 'x', kind: 'availability', target: 100 })).status).toBe(400);

    const id = avail.body.data.slo.id;
    const q = `?projectId=${t.projectId}`;
    const patched = await api('PATCH', `/api/v1/slos/${id}${q}`, { token: t.accessToken, body: { target: 30 } });
    expect(patched.status).toBe(200);
    expect(patched.body.data.slo.status.state).toBe('healthy');
    expect((await api('PATCH', `/api/v1/slos/${id}${q}`, { token: t.accessToken, body: { thresholdMs: 100 } })).status).toBe(400);

    const list = await api('GET', `/api/v1/slos${q}`, { token: t.accessToken });
    expect(list.body.data.slos.map((s: any) => s.name)).toEqual(['Pay works', 'Everything', 'Pay fast']);
    expect(list.body.data.slos[0].target).toBe(30);

    // Another tenant can't touch it, even naming its own project.
    const otherQ = `?projectId=${other.projectId}`;
    expect((await api('DELETE', `/api/v1/slos/${id}${otherQ}`, { token: other.accessToken })).status).toBe(404);
    expect((await api('DELETE', `/api/v1/slos/${id}${q}`, { token: t.accessToken })).status).toBe(200);
    expect((await api('DELETE', `/api/v1/slos/${id}${q}`, { token: t.accessToken })).status).toBe(404);

    await waitFor(
      async () => {
        const res = await api('GET', `/api/v1/projects/${t.projectId}/activity`, { token: t.accessToken });
        const actions = (res.body.data?.events ?? []).map((e: any) => e.action);
        return ['slo.created', 'slo.updated', 'slo.deleted'].every((a) => actions.includes(a));
      },
      { label: 'slo audit events' },
    );
  });
});
