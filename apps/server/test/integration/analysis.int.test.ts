import { beforeAll, describe, expect, it } from 'vitest';
import { api, createIngestKey, logEntry, mongoCount, registerTenant, Tenant, waitFor } from './harness';

describe('incident analysis (real Mongo)', () => {
  let t: Tenant;
  const minute = 60_000;
  // A closed window an hour ago, so nothing else lands in it while the test runs.
  const to = new Date(Math.floor((Date.now() - 60 * minute) / minute) * minute);
  const from = new Date(to.getTime() - 15 * minute);
  const at = (ms: number) => new Date(ms).toISOString();

  beforeAll(async () => {
    t = await registerTenant('analysis');
    const { key } = await createIngestKey(t);
    // Baseline (the hour before, 4× the window): the same rate, both endpoints healthy and fast.
    const baseline = Array.from({ length: 160 }, (_, i) =>
      logEntry({ endpoint: i % 2 ? '/pay' : '/cart', method: 'POST', latencyMs: 40, timestamp: at(from.getTime() - (i + 1) * 22_000) }),
    );
    // Incident: /pay fails with 503 and slows down; /cart is unchanged.
    const incident = Array.from({ length: 40 }, (_, i) =>
      logEntry({
        endpoint: i % 2 ? '/pay' : '/cart',
        method: 'POST',
        statusCode: i % 2 ? 503 : 200,
        latencyMs: i % 2 ? 4000 : 40,
        timestamp: at(from.getTime() + (i + 1) * 20_000),
      }),
    );
    for (const logs of [baseline, incident])
      expect((await api('POST', '/api/v1/ingest', { apiKey: key, body: { logs } })).status).toBe(202);
    await waitFor(async () => (await mongoCount('api_logs', { projectId: t.projectId })) === 200, { label: 'raw logs' });
  });

  it('ranks the failing endpoint first, with the evidence and breakdowns', async () => {
    const res = await api('GET', `/api/v1/analysis?projectId=${t.projectId}&from=${from.toISOString()}&to=${to.toISOString()}`, {
      token: t.accessToken,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const d = res.body.data;
    expect(d.overall.incident).toMatchObject({ requests: 40, errors: 20, errorRate: 50 });
    expect(d.overall.baseline).toMatchObject({ requests: 160, errors: 0 });
    expect(d.baseline.to).toBe(from.toISOString());
    const pay = d.findings.filter((f: any) => f.value === 'POST /pay');
    expect(pay.map((f: any) => f.kind)).toEqual(expect.arrayContaining(['concentrated', 'slower']));
    expect(d.findings[0].value).toBe('POST /pay');
    expect(d.summary).toMatch(/^In this window the error rate rose to 50%/);
    expect(d.dimensions.status.find((r: any) => r.value === '503')).toMatchObject({ incident: { requests: 20, serverErrors: 20 } });
    expect(d.dimensions.endpoint.find((r: any) => r.value === 'POST /pay').incident.p95).toBeGreaterThanOrEqual(3900);
  });

  it('scopes to one endpoint, and is private to the project', async () => {
    const q = `from=${from.toISOString()}&to=${to.toISOString()}&method=POST&endpoint=/cart`;
    const res = await api('GET', `/api/v1/analysis?projectId=${t.projectId}&${q}`, { token: t.accessToken });
    expect(res.body.data.overall.incident).toMatchObject({ requests: 20, errors: 0 });
    expect(res.body.data.findings).toEqual([]);
    const other = await registerTenant('analysis-other');
    expect((await api('GET', `/api/v1/analysis?projectId=${t.projectId}&${q}`, { token: other.accessToken })).status).toBe(403);
  });
});
