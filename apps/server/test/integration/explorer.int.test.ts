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
});
