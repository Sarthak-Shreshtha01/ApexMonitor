import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { appWith, FakeRedis, PROJECT_A, PROJECT_B, project } from '../../helpers/fakes';

const redis = new FakeRedis();
vi.mock('@infrastructure/redis', () => ({ getRedis: () => redis }));
const listProjects = vi.fn();
vi.mock('@modules/users/user.service', () => ({
  UserService: class {
    listProjects = listProjects;
  },
}));
const breakdown = vi.fn();
vi.mock('@modules/analysis/analysis.repository', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  AnalysisRepository: class {
    breakdown = breakdown;
  },
}));
const create = vi.fn();
vi.mock('@anthropic-ai/sdk', () => {
  class APIError extends Error {
    status = 500;
  }
  class Anthropic {
    static APIError = APIError;
    beta = { messages: { create } };
  }
  return { default: Anthropic };
});

const { findings, overall, summarise } = await import('@modules/analysis/analysis.model');
const { baselineWindow, pairRows } = await import('@modules/analysis/analysis.repository');
const { evidenceForModel } = await import('@modules/analysis/ai-summary');
const { analysisRouter } = await import('@modules/analysis/analysis.router');
const { signAccessToken } = await import('@shared/auth/tokens');
const { config } = await import('@config');

type Side = { requests: number; errors: number; serverErrors: number; p95: number | null };
const s = (requests: number, errors = 0, p95: number | null = 100): Side => ({ requests, errors, serverErrors: errors, p95 });
const row = (value: string, incident: Side, baseline: Side) => ({ value, incident, baseline });
const dims = (o: Record<string, ReturnType<typeof row>[]> = {}) =>
  ({ endpoint: [], status: [], region: [], client: [], userAgent: [], sdkVersion: [], tag: [], ...o }) as never;
const totals = (incident: Side, baseline: Side, minutes = 60) => ({
  incident: { ...incident, minutes },
  baseline: { ...baseline, minutes: minutes * 4 },
});

describe('baselineWindow', () => {
  it('is 4× the incident just before it, clamped to 1–24 hours', () => {
    const from = new Date('2026-12-13T04:00:00Z');
    expect(baselineWindow(from, new Date('2026-12-13T05:00:00Z')).from.toISOString()).toBe('2026-12-13T00:00:00.000Z');
    expect(baselineWindow(from, new Date('2026-12-13T04:05:00Z')).from.toISOString()).toBe('2026-12-13T03:00:00.000Z');
    expect(baselineWindow(from, new Date('2026-12-14T04:00:00Z')).from.toISOString()).toBe('2026-12-12T04:00:00.000Z');
    expect(baselineWindow(from, new Date('2026-12-13T05:00:00Z')).to).toEqual(from);
  });
});

describe('pairRows', () => {
  it('pairs incident and baseline per value, names blanks, and ranks by incident errors', () => {
    const rows = pairRows([
      { _id: { v: 'GET /a', incident: true }, requests: 10, errors: 1, serverErrors: 0, p95: [12.4] },
      { _id: { v: 'GET /a', incident: false }, requests: 40, errors: 0, serverErrors: 0, p95: [11] },
      { _id: { v: 'GET /b', incident: true }, requests: 5, errors: 5, serverErrors: 5, p95: [] },
      { _id: { v: null, incident: false }, requests: 3, errors: 0, serverErrors: 0, p95: [1] },
    ]);
    expect(rows.map((r) => r.value)).toEqual(['GET /b', 'GET /a', '(none)']);
    expect(rows[1]).toEqual({
      value: 'GET /a',
      incident: { ...s(10, 1, 12), serverErrors: 0 },
      baseline: { requests: 40, errors: 0, serverErrors: 0, p95: 11 },
    });
    expect(rows[1].incident.serverErrors).toBe(0);
    expect(rows[0].incident.p95).toBeNull();
    expect(rows[2].incident).toEqual({ requests: 0, errors: 0, serverErrors: 0, p95: null });
  });
});

describe('findings', () => {
  it('names an endpoint that got much slower', () => {
    const list = findings(
      totals(s(200, 2, 5000), s(800, 8, 300)),
      dims({ endpoint: [row('POST /pay', s(100, 1, 26000), s(400, 4, 750)), row('GET /a', s(100, 1, 50), s(400, 4, 50))] }),
    );
    expect(list[0]).toMatchObject({ kind: 'slower', value: 'POST /pay', text: 'POST /pay p95 went from 750ms to 26000ms.' });
    expect(list.some((f) => f.value === 'GET /a')).toBe(false);
  });

  it('names a value that fails far more than before and more than the service', () => {
    const list = findings(
      totals(s(400, 60), s(1600, 40)),
      dims({ endpoint: [row('GET /pay/:id', s(100, 45), s(400, 20)), row('GET /a', s(300, 15), s(1200, 20))] }),
    );
    expect(list.find((f) => f.kind === 'error_rate_up')).toMatchObject({
      value: 'GET /pay/:id',
      text: 'GET /pay/:id failed 45% of the time, up from 5%.',
    });
  });

  it('a new concentration of failures is a cause; the usual one is not', () => {
    // Before: failures spread evenly. Now: 90% of them on one endpoint carrying 30% of traffic.
    const changed = findings(
      totals(s(1000, 50), s(4000, 40)),
      dims({ endpoint: [row('GET /x', s(300, 45), s(1200, 10)), row('GET /y', s(700, 5), s(2800, 30))] }),
    );
    expect(changed.find((f) => f.kind === 'concentrated')).toMatchObject({ value: 'GET /x' });

    // Same shape before and after (a 404-prone route): nothing to report.
    const steady = findings(
      totals(s(1000, 50), s(4000, 200)),
      dims({
        endpoint: [row('GET /x', s(300, 36), s(1200, 144)), row('GET /y', s(700, 14), s(2800, 56))],
        status: [row('404', s(36, 36), s(144, 144))],
      }),
    );
    expect(steady.filter((f) => f.kind === 'concentrated')).toEqual([]);
  });

  it('a value carrying all the traffic is the service, not an explanation', () => {
    const list = findings(totals(s(1000, 100), s(4000, 10)), dims({ sdkVersion: [row('1.4.0', s(1000, 100), s(4000, 10))] }));
    expect(list.filter((f) => f.dimension === 'sdkVersion')).toEqual([]);
  });

  it('flags a version that first appeared in the window, a traffic surge and one dominant client', () => {
    const list = findings(
      totals(s(1200, 60), s(1600, 8), 60),
      dims({
        sdkVersion: [row('2.0.0', s(600, 55), s(0, 0, null)), row('1.4.0', s(600, 5), s(1600, 8))],
        client: [row('abcdef0123456789', s(700, 10), s(100, 0))],
      }),
    );
    expect(list.map((f) => f.kind)).toEqual(expect.arrayContaining(['new', 'traffic_surge', 'dominant_client']));
    expect(list.find((f) => f.kind === 'new')!.text).toContain('SDK version 2.0.0 first appeared');
    expect(list.find((f) => f.kind === 'dominant_client')!.text).toContain(
      'One client (abcdef0123…) sent 58% of all requests (usually 6%)',
    );
  });

  it('summarises what changed and the best-supported causes, or says nothing stands out', () => {
    const t = totals(s(200, 40, 5000), s(800, 8, 300));
    const o = overall(t);
    expect(o.incident).toMatchObject({ errorRate: 20, requestsPerMinute: 3.3 });
    const text = summarise(o, findings(t, dims({ endpoint: [row('POST /pay', s(150, 38, 26000), s(600, 6, 750))] })));
    expect(text).toMatch(/^In this window the error rate rose to 20% \(usually 1%\), and p95 latency rose to 5000ms/);
    expect(text).toContain('Most likely related:');
    expect(summarise(overall(totals(s(100, 1), s(400, 4))), [])).toBe('Error rate (1%) and latency look close to usual for this window.');
    expect(summarise(overall(totals(s(0), s(400, 4))), [])).toContain('No requests were recorded');
  });
});

describe('evidenceForModel', () => {
  it('sends aggregates only: no client hashes or user agents', () => {
    const e = evidenceForModel({
      scope: 'all requests',
      overall: overall(totals(s(10), s(40))),
      findings: [
        { kind: 'dominant_client', dimension: 'client', value: 'hash', text: 'one client', score: 50, evidence: {} as never },
        { kind: 'slower', dimension: 'endpoint', value: 'GET /a', text: 'slower', score: 40, evidence: {} as never },
      ],
      dimensions: dims({ client: [row('hash', s(1), s(1))], userAgent: [row('curl', s(1), s(1))], endpoint: [row('GET /a', s(1), s(1))] }),
    });
    expect(JSON.stringify(e)).not.toContain('hash');
    expect(JSON.stringify(e)).not.toContain('curl');
    expect(Object.keys(e.breakdowns).sort()).toEqual(['endpoint', 'region', 'sdkVersion', 'status', 'tag']);
    expect(e.findings).toEqual([{ kind: 'slower', text: 'slower', score: 40 }]);
  });
});

describe('/analysis API', () => {
  const app = appWith((a) => a.use('/analysis', analysisRouter));
  const auth = { authorization: `Bearer ${signAccessToken({ id: 'usr_1', email: 'u@example.test' })}` };
  const to = new Date(Math.floor(Date.now() / 60_000) * 60_000);
  const from = new Date(to.getTime() - 3_600_000);
  const window = `from=${from.toISOString()}&to=${to.toISOString()}`;
  const result = () => ({
    totals: totals(s(200, 40, 5000), s(800, 8, 300)),
    dimensions: dims({ endpoint: [row('POST /pay', s(150, 38, 26000), s(600, 6, 750))] }),
    baseline: baselineWindow(from, to),
  });

  beforeEach(() => {
    redis.store.clear();
    breakdown.mockReset();
    breakdown.mockResolvedValue(result());
    create.mockReset();
    listProjects.mockResolvedValue([project(PROJECT_A, 'developer')]);
    config.ANTHROPIC_API_KEY = undefined;
  });

  it('requires authentication and membership of the project', async () => {
    expect((await request(await app).get(`/analysis?projectId=${PROJECT_A}&${window}`)).status).toBe(401);
    expect(
      (
        await request(await app)
          .get(`/analysis?projectId=${PROJECT_B}&${window}`)
          .set(auth)
      ).status,
    ).toBe(403);
  });

  it('returns the overall change, findings and breakdowns, and caches them', async () => {
    const res = await request(await app)
      .get(`/analysis?projectId=${PROJECT_A}&${window}&method=post&endpoint=/pay`)
      .set(auth);
    expect(res.status).toBe(200);
    expect(res.body.data.scope).toEqual({ method: 'POST', endpoint: '/pay', text: 'POST /pay' });
    expect(res.body.data.findings[0]).toMatchObject({ kind: 'slower', value: 'POST /pay' });
    expect(res.body.data.ai).toEqual({ available: false });
    expect(breakdown.mock.calls[0][0]).toMatchObject({ projectId: PROJECT_A, method: 'POST', endpoint: '/pay' });
    await request(await app)
      .get(`/analysis?projectId=${PROJECT_A}&${window}&method=post&endpoint=/pay`)
      .set(auth);
    expect(breakdown).toHaveBeenCalledTimes(1);
  });

  it('refuses a reversed window, one over 24 hours and one older than the logs are kept', async () => {
    const bad = async (q: string) =>
      (
        await request(await app)
          .get(`/analysis?projectId=${PROJECT_A}&${q}`)
          .set(auth)
      ).status;
    expect(await bad(`from=${to.toISOString()}&to=${from.toISOString()}`)).toBe(400);
    expect(await bad(`from=${new Date(to.getTime() - 25 * 3_600_000).toISOString()}&to=${to.toISOString()}`)).toBe(400);
    expect(await bad(`from=2020-01-01T00:00:00Z&to=2020-01-01T01:00:00Z`)).toBe(400);
    expect(breakdown).not.toHaveBeenCalled();
  });

  it('AI summary: 503 when no key is configured', async () => {
    const res = await request(await app)
      .post('/analysis/ai-summary')
      .set(auth)
      .send({ projectId: PROJECT_A, from, to });
    expect(res.status).toBe(503);
    expect(create).not.toHaveBeenCalled();
  });

  it('AI summary: asks Claude with the aggregated evidence and fallbacks on, and caches the answer', async () => {
    config.ANTHROPIC_API_KEY = 'sk-test';
    create.mockResolvedValue({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'POST /pay got slow. Check the bank adapter.' }] });
    const res = await request(await app)
      .post('/analysis/ai-summary')
      .set(auth)
      .send({ projectId: PROJECT_A, from, to });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ summary: 'POST /pay got slow. Check the bank adapter.', declined: false });
    const params = create.mock.calls[0][0];
    expect(params).toMatchObject({ model: 'claude-opus-5-5', fallbacks: 'default', betas: ['server-side-fallback-2026-07-01'] });
    expect(JSON.parse(params.messages[0].content).findings[0]).toMatchObject({ kind: 'slower' });
    await request(await app)
      .post('/analysis/ai-summary')
      .set(auth)
      .send({ projectId: PROJECT_A, from, to });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('AI summary: a refusal is reported as declined; an API failure is a 502', async () => {
    config.ANTHROPIC_API_KEY = 'sk-test';
    create.mockResolvedValueOnce({ stop_reason: 'refusal', content: [] });
    const declined = await request(await app)
      .post('/analysis/ai-summary')
      .set(auth)
      .send({ projectId: PROJECT_A, from, to });
    expect(declined.body.data).toEqual({ summary: null, declined: true });
    redis.store.clear();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    create.mockRejectedValueOnce(new Error('socket hang up'));
    expect(
      (
        await request(await app)
          .post('/analysis/ai-summary')
          .set(auth)
          .send({ projectId: PROJECT_A, from, to })
      ).status,
    ).toBe(502);
  });
});
