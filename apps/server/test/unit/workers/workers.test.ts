import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeChannel, FakePg, FakeRedis, PROJECT_A, PROJECT_B, fakeRabbit } from '../../helpers/fakes';

const channel = new FakeChannel();
const pg = new FakePg();
const redis = new FakeRedis();
vi.mock('@infrastructure/rabbitmq', async (importOriginal) => ({ ...(await importOriginal<object>()), ...fakeRabbit(channel) }));
vi.mock('@infrastructure/db/postgres', () => ({ getPg: () => pg }));
vi.mock('@infrastructure/redis', () => ({ getRedis: () => redis }));

const insertMany = vi.fn();
vi.mock('@modules/logs/logs.schema', () => ({ ApiLog: { insertMany: (...a: unknown[]) => insertMany(...a) } }));
const rumInsertMany = vi.fn();
vi.mock('@modules/rum/rum.schema', () => ({ RumRawEvent: { insertMany: (...a: unknown[]) => rumInsertMany(...a) } }));
const createInsight = vi.fn();
vi.mock('@modules/insights/insights.repository', () => ({
  InsightsRepository: class {
    createInsight = createInsight;
  },
}));

const alertsRepo = {
  getActiveRules: vi.fn(),
  getWindowStats: vi.fn(),
  recordEvaluation: vi.fn(),
  transition: vi.fn(),
  isConfirmedMemberEmail: vi.fn(),
};
vi.mock('@modules/alerts/alerts.repository', () => ({
  AlertsRepository: class {
    constructor() {
      return alertsRepo;
    }
  },
}));
const sendWebhook = vi.fn();
class UnsafeWebhookError extends Error {}
vi.mock('@shared/net/webhook', () => ({ sendWebhook: (...a: unknown[]) => sendWebhook(...a), UnsafeWebhookError }));

const { RawLogWorker } = await import('@workers/raw-log.worker');
const { AggregationWorker } = await import('@workers/aggregation.worker');
const { AnomalyWorker, minuteHistKey, cooldownKey } = await import('@workers/anomaly.worker');
const { RumWorker } = await import('@workers/rum.worker');
const { AlertWorker, evaluateRule, ALERT_PASS_LOCK_KEY } = await import('@workers/alert.worker');
const { OutboxRelay, defaultOutboxHandlers } = await import('@workers/outbox.relay');
const { OUTBOX_MAX_ATTEMPTS, PermanentDeliveryError, outboxRetryDelaySeconds } = await import('@shared/outbox/outbox');
const { eventBus } = await import('@events/event-bus');
const { setMailTransport } = await import('@shared/net/mailer');

const log = (o: Record<string, unknown> = {}) => ({
  projectId: PROJECT_A,
  method: 'GET',
  endpoint: '/a',
  statusCode: 200,
  latencyMs: 10,
  timestamp: '2026-03-01T10:15:00.000Z',
  ...o,
});

beforeEach(() => {
  channel.acked = [];
  channel.nacked = [];
  pg.calls = [];
  redis.lists.clear();
  redis.hll.clear();
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('RawLogWorker', () => {
  beforeEach(async () => {
    await new RawLogWorker().start();
  });

  it('consumes raw_log_queue with prefetch 200 and acks after insert', async () => {
    expect(channel.prefetch).toHaveBeenCalledWith(200);
    insertMany.mockResolvedValueOnce([]);
    const msg = await channel.deliver('raw_log_queue', [log()]);
    expect(insertMany).toHaveBeenCalledWith([expect.objectContaining({ projectId: PROJECT_A })], { ordered: false });
    expect(channel.acked).toContain(msg);
  });

  it('acks duplicate-key errors (idempotent redelivery)', async () => {
    insertMany.mockRejectedValueOnce(Object.assign(new Error('dup'), { code: 11000 }));
    const msg = await channel.deliver('raw_log_queue', [log()]);
    expect(channel.acked).toContain(msg);
  });

  it('dead-letters other failures (nack, no requeue)', async () => {
    insertMany.mockRejectedValueOnce(new Error('mongo down'));
    const msg = await channel.deliver('raw_log_queue', [log()]);
    expect(channel.nacked).toEqual([{ msg, allUpTo: false, requeue: false }]);
  });

  it('dead-letters malformed JSON', async () => {
    await channel.deliver('raw_log_queue', 'not json');
    expect(channel.nacked).toHaveLength(1);
  });

  it('ignores null deliveries (consumer cancelled)', async () => {
    await channel.consumers.get('raw_log_queue')!(null);
    expect(channel.acked).toHaveLength(0);
  });
});

describe('AggregationWorker', () => {
  beforeEach(async () => {
    await new AggregationWorker().start();
  });

  it('groups by project/endpoint/method/hour and upserts hourly_metrics with Apdex buckets', async () => {
    const emitted: unknown[] = [];
    eventBus.once('aggregation.completed', (p) => emitted.push(p));
    await channel.deliver('aggregation_queue', [
      log({ latencyMs: 100 }),
      log({ latencyMs: 800 }),
      log({ latencyMs: 3000 }),
      log({ latencyMs: 50, statusCode: 503 }),
      log({ method: 'POST' }),
      log({ projectId: PROJECT_B }),
    ]);
    const upserts = pg.calls.filter((c) => c.sql.includes('INSERT INTO hourly_metrics'));
    expect(upserts).toHaveLength(3);
    const get = upserts.find((c) => c.params[0] === PROJECT_A && c.params[2] === 'GET')!;
    // [project, endpoint, method, bucket, count, errors, latencySum, min, max, histogram, satisfied, tolerating, frustrated, 5xx]
    expect(get.params.slice(4, 6)).toEqual([4, 1]);
    expect(get.params.slice(10)).toEqual([1, 1, 2, 1]);
    expect(emitted).toEqual([{ projectIds: [PROJECT_A, PROJECT_B] }]);
    expect(channel.acked).toHaveLength(1);
  });

  it('Apdex counts every error the error rate counts (4xx too) as frustrated (KI-49)', async () => {
    await channel.deliver('aggregation_queue', [log({ latencyMs: 50, statusCode: 404 }), log({ latencyMs: 50, statusCode: 200 })]);
    const upsert = pg.calls.find((c) => c.sql.includes('INSERT INTO hourly_metrics'))!;
    expect(upsert.params.slice(4, 6)).toEqual([2, 1]);
    // A 404 is an error and frustrated, but not a server error (availability SLOs).
    expect(upsert.params.slice(10)).toEqual([1, 0, 1, 0]);
  });

  it('dead-letters when the database write fails', async () => {
    pg.query.mockRejectedValueOnce(new Error('pg down'));
    await channel.deliver('aggregation_queue', [log()]);
    expect(channel.nacked).toHaveLength(1);
  });

  it('hour buckets are computed in UTC regardless of server timezone (KI-9)', async () => {
    const tz = process.env.TZ;
    process.env.TZ = 'Asia/Kolkata';
    try {
      await channel.deliver('aggregation_queue', [log({ timestamp: '2026-03-01T10:15:00.000Z' })]);
      const bucket = pg.calls.find((c) => c.sql.includes('INSERT INTO hourly_metrics'))!.params[3] as Date;
      expect(bucket.toISOString()).toBe('2026-03-01T10:00:00.000Z');
    } finally {
      process.env.TZ = tz;
    }
  });

  it('sends mergeable statistics: latency sum, min, max and histogram (KI-8)', async () => {
    const { latencyHistogram } = await import('@shared/utils/math.utils');
    await channel.deliver('aggregation_queue', [log({ latencyMs: 10 }), log({ latencyMs: 30 }), log({ latencyMs: 1000 })]);
    const call = pg.calls.find((c) => c.sql.includes('INSERT INTO hourly_metrics'))!;
    expect(call.params.slice(4, 10)).toEqual([3, 0, 1040, 10, 1000, latencyHistogram([10, 30, 1000])]);
    // merged on conflict, never averaged or max-ed
    expect(call.sql).toContain('latency_sum_ms   = hourly_metrics.latency_sum_ms + EXCLUDED.latency_sum_ms');
    expect(call.sql).toContain('apex_hist_add(hourly_metrics.latency_hist, EXCLUDED.latency_hist)');
    expect(call.sql).not.toMatch(/\(hourly_metrics\.avg_ms \+ EXCLUDED\.avg_ms\) \/ 2/);
    expect(call.sql).not.toMatch(/GREATEST\(hourly_metrics\.p9[59]_ms/);
  });
});

describe('AnomalyWorker (time-based baselines, KI-27)', () => {
  // Fixed clock: "now" is 10:15:30 UTC; minute(-n) is a timestamp n minutes earlier.
  const NOW = Date.parse('2026-03-01T10:15:30.000Z');
  const at = (minutesAgo: number, second = 10) => new Date(NOW - minutesAgo * 60_000 - 30_000 + second * 1000).toISOString();
  /** `perMinute` requests at `latencyMs` in each of the given minutes. */
  const traffic = (minutesAgo: number[], latencyMs: number, perMinute = 5, o: Record<string, unknown> = {}) =>
    minutesAgo.flatMap((m) => Array.from({ length: perMinute }, (_, i) => log({ latencyMs, timestamp: at(m, i), ...o })));
  const history = (n: number) => Array.from({ length: n }, (_, i) => i + 1); // minutes 1..n ago

  beforeEach(async () => {
    createInsight.mockReset();
    redis.hashes.clear();
    for (const k of [...redis.store.keys()]) if (k.startsWith('anomaly:')) redis.store.delete(k);
    await new AnomalyWorker(() => NOW).start();
  });

  it('records a latency histogram per method, endpoint and UTC minute of the request, with a TTL', async () => {
    await channel.deliver('anomaly_queue', [
      log({ latencyMs: 10, timestamp: at(0) }),
      log({ latencyMs: 10, timestamp: at(0) }),
      log({ method: 'POST', latencyMs: 10, timestamp: at(3) }),
    ]);
    const minute = Math.floor(NOW / 60_000);
    const get = redis.hashes.get(minuteHistKey(PROJECT_A, 'GET', '/a', minute));
    expect([...get!.values()].map(Number)).toEqual([2]);
    expect(redis.hashes.has(minuteHistKey(PROJECT_A, 'POST', '/a', minute - 3))).toBe(true);
    expect(redis.ttl.get(minuteHistKey(PROJECT_A, 'GET', '/a', minute))).toBe(35 * 60);
    expect(channel.acked).toHaveLength(1);
  });

  it('a spike after enough stable minutes creates one insight and emits anomaly.detected', async () => {
    const events: any[] = [];
    eventBus.once('anomaly.detected', (p) => events.push(p));
    await channel.deliver('anomaly_queue', traffic(history(10), 20));
    expect(createInsight).not.toHaveBeenCalled();

    await channel.deliver('anomaly_queue', traffic([0], 5000));
    expect(createInsight).toHaveBeenCalledTimes(1);
    const insight = createInsight.mock.calls[0][0];
    expect(insight).toMatchObject({ projectId: PROJECT_A, endpoint: '/a', type: 'latency_spike', severity: 'warning' });
    expect(insight.message).toContain('GET /a');
    expect(insight.metadata).toMatchObject({ method: 'GET', baselineMinutes: 10 });
    expect(insight.metadata.currentP99).toBeGreaterThan(4500);
    expect(insight.metadata.baselineP99).toBeLessThan(25);
    expect(events[0]).toMatchObject({ projectId: PROJECT_A, endpoint: '/a', type: 'latency_spike' });
  });

  it('a perfectly flat baseline still detects a spike (zero spread)', async () => {
    await channel.deliver('anomaly_queue', [...traffic(history(6), 20), ...traffic([0], 900)]);
    expect(createInsight).toHaveBeenCalledTimes(1);
  });

  it('later batches in the same spike are in cooldown: one insight, not one per batch', async () => {
    await channel.deliver('anomaly_queue', traffic(history(10), 20));
    for (let i = 0; i < 4; i++) await channel.deliver('anomaly_queue', traffic([0], 5000));
    expect(createInsight).toHaveBeenCalledTimes(1);
    expect(redis.ttl.get(cooldownKey(PROJECT_A, 'GET', '/a'))).toBe(300);
  });

  it('needs at least 5 minutes of baseline', async () => {
    await channel.deliver('anomaly_queue', [...traffic(history(4), 20), ...traffic([0], 5000)]);
    expect(createInsight).not.toHaveBeenCalled();
  });

  it('batch size does not matter: one request per batch builds the same baseline as one big batch', async () => {
    for (const entry of traffic(history(8), 20)) await channel.deliver('anomaly_queue', [entry]);
    for (const entry of traffic([0], 5000)) await channel.deliver('anomaly_queue', [entry]);
    expect(createInsight).toHaveBeenCalledTimes(1);
  });

  it('ignores small or thinly sampled changes', async () => {
    // 20 ms -> 40 ms is a big z-score on a flat line but only 20 ms slower: not worth an alert.
    await channel.deliver('anomaly_queue', [...traffic(history(10), 20), ...traffic([0], 40)]);
    // One slow request in a minute is not enough to judge a p99.
    await channel.deliver('anomaly_queue', [
      ...traffic(history(10), 20, 5, { endpoint: '/b' }),
      log({ endpoint: '/b', latencyMs: 9000, timestamp: at(0) }),
    ]);
    expect(createInsight).not.toHaveBeenCalled();
  });

  it('baselines are kept per method (GET and POST on the same path are separate)', async () => {
    // A slow POST /a is normal; it must not look like a GET /a spike, nor be judged against fast GETs.
    await channel.deliver('anomaly_queue', [...traffic(history(10), 20), ...traffic(history(10), 2000, 5, { method: 'POST' })]);
    await channel.deliver('anomaly_queue', traffic([0], 2000, 5, { method: 'POST' }));
    expect(createInsight).not.toHaveBeenCalled();
    await channel.deliver('anomaly_queue', traffic([0], 2000));
    expect(createInsight).toHaveBeenCalledWith(expect.objectContaining({ metadata: expect.objectContaining({ method: 'GET' }) }));
  });

  it('a spike whose batch spans two minutes is caught in the first minute', async () => {
    // Most of the spike lands in the previous minute and its tail in this one. Judging only the
    // newest minute compared the tail with a baseline that already held the spike, and missed it.
    await channel.deliver(
      'anomaly_queue',
      traffic(
        history(10).map((m) => m + 1),
        20,
      ),
    );
    await channel.deliver('anomaly_queue', [...traffic([1], 5000, 7), ...traffic([0], 5000, 3)]);
    expect(createInsight).toHaveBeenCalledTimes(1);
    expect(createInsight.mock.calls[0][0].metadata.minute).toBe(new Date((Math.floor(NOW / 60_000) - 1) * 60_000).toISOString());
  });

  it('old (late or backfilled) minutes feed the baseline but are not evaluated', async () => {
    await channel.deliver('anomaly_queue', [
      ...traffic(
        history(20).map((m) => m + 10),
        20,
      ),
      ...traffic([8], 5000),
    ]);
    expect(createInsight).not.toHaveBeenCalled();
  });

  it('dead-letters on failure', async () => {
    createInsight.mockRejectedValueOnce(new Error('pg down'));
    await channel.deliver('anomaly_queue', [...traffic(history(10), 20), ...traffic([0], 9000)]);
    expect(channel.nacked).toHaveLength(1);
  });
});

describe('RumWorker', () => {
  const event = (o: Record<string, unknown> = {}) => ({
    eventId: crypto.randomUUID(),
    projectId: PROJECT_A,
    type: 'page_view',
    path: '/p',
    referrerSource: 'direct',
    sessionHash: 's1',
    visitorHash: 'v1',
    ttfbMs: 100,
    fcpMs: null,
    lcpMs: 300,
    browserName: 'Chrome',
    osName: 'macOS',
    deviceType: 'desktop',
    countryCode: 'IN',
    regionCode: 'KA',
    timestamp: '2026-03-01T10:59:59.000Z',
    sdkVersion: '1.0.0',
    ...o,
  });
  beforeEach(async () => {
    rumInsertMany.mockReset();
    await new RumWorker().start();
  });

  it('stores raw events, aggregates per dimension and UTC hour, counts uniques via HLL', async () => {
    await channel.deliver('rum_queue', {
      batchId: 'b',
      projectId: PROJECT_A,
      receivedAt: 'now',
      events: [
        event(),
        event({ visitorHash: 'v2', sessionHash: 's2', ttfbMs: 300 }),
        event({ type: 'web_vital', lcpMs: null }),
        event({ path: '/other' }),
      ],
    });
    expect(rumInsertMany).toHaveBeenCalledTimes(1);
    const upserts = pg.calls.filter((c) => c.sql.includes('INSERT INTO hourly_rum_metrics'));
    expect(upserts).toHaveLength(2);
    const p = upserts.find((c) => c.params[1] === '/p')!.params;
    expect(p[7]).toBe('2026-03-01T10:00:00.000Z');
    expect(p[8]).toBe(2); // page views (web_vital not counted)
    expect(p[9]).toBe(2); // unique visitors
    expect(p[10]).toBe(2); // unique sessions
    expect(p[11]).toBeCloseTo((100 + 300 + 100) / 3); // avg ttfb
    expect(p[12]).toBeNull(); // no fcp samples
    expect(p[13]).toBe(300); // lcp avg of the two with values
    expect(p.slice(14)).toEqual([3, 0, 2]);
    expect(channel.acked).toHaveLength(1);
  });

  it('tolerates duplicate raw events but dead-letters other storage errors', async () => {
    rumInsertMany.mockRejectedValueOnce(Object.assign(new Error('dup'), { code: 11000 }));
    await channel.deliver('rum_queue', { batchId: 'b', projectId: PROJECT_A, receivedAt: 'now', events: [event()] });
    expect(channel.acked).toHaveLength(1);
    rumInsertMany.mockRejectedValueOnce(new Error('mongo down'));
    await channel.deliver('rum_queue', { batchId: 'b', projectId: PROJECT_A, receivedAt: 'now', events: [event()] });
    expect(channel.nacked).toHaveLength(1);
  });
});

describe('evaluateRule', () => {
  const r = (condition_type: string, threshold: number) => ({ condition_type, threshold, window_minutes: 5 }) as never;
  it('error rate: strictly above the threshold breaches; no traffic never does', () => {
    expect(evaluateRule(r('error_rate_high', 5), { totalRequests: 100, totalErrors: 6, p99Ms: 1 })).toMatchObject({
      breached: true,
      value: 6,
    });
    expect(evaluateRule(r('error_rate_high', 5), { totalRequests: 100, totalErrors: 5, p99Ms: 1 })).toMatchObject({
      breached: false,
      value: 5,
    });
    expect(evaluateRule(r('error_rate_high', 5), { totalRequests: 0, totalErrors: 0, p99Ms: null })).toMatchObject({
      breached: false,
      value: null,
    });
  });
  it('p99 latency: compares the window p99 with the threshold in ms', () => {
    const e = evaluateRule(r('latency_p99_high', 500), { totalRequests: 3, totalErrors: 0, p99Ms: 900.4 });
    expect(e).toMatchObject({ breached: true, value: 900 });
    expect(e.summary).toContain('p99 latency 900ms');
    expect(evaluateRule(r('latency_p99_high', 500), { totalRequests: 0, totalErrors: 0, p99Ms: null }).breached).toBe(false);
  });
  it('unknown conditions never breach', () => {
    expect(evaluateRule(r('cpu_high', 1), { totalRequests: 1, totalErrors: 1, p99Ms: 1 }).breached).toBe(false);
  });
});

describe('AlertWorker (KI-18)', () => {
  const rule = (o: Record<string, unknown> = {}) => ({
    id: 1,
    project_id: PROJECT_A,
    name: 'r',
    condition_type: 'error_rate_high',
    endpoint_filter: null,
    threshold: 5,
    window_minutes: 5,
    notify_webhook: null,
    state: 'ok',
    is_active: true,
    ...o,
  });
  const breaching = { totalRequests: 100, totalErrors: 6, p99Ms: 10 };
  const healthy = { totalRequests: 100, totalErrors: 0, p99Ms: 10 };
  // singleton: false — the cluster-wide pass lock has its own tests below
  const worker = new AlertWorker({ singleton: false }) as unknown as { evaluateRules(): Promise<boolean>; start(): void; stop(): void };
  const queued = () => alertsRepo.transition.mock.calls.at(-1)![5] as Array<{ topic: string; payload: any }>;
  const payloadOf = (topic: string) => queued().find((n) => n.topic === topic)?.payload;

  beforeEach(() => {
    Object.values(alertsRepo).forEach((f) => f.mockReset());
    alertsRepo.transition.mockResolvedValue(41);
    sendWebhook.mockReset();
    sendWebhook.mockResolvedValue(200);
  });
  afterEach(() => worker.stop());

  it('records a heartbeat when a pass finishes, for the status page', async () => {
    redis.store.delete('alerts:last-pass');
    alertsRepo.getActiveRules.mockResolvedValue([]);
    const before = Date.now();
    expect(await worker.evaluateRules()).toBe(true);
    expect(Number(redis.store.get('alerts:last-pass'))).toBeGreaterThanOrEqual(before);
  });

  it('ok → firing on breach: commits the event with its realtime event and webhook queued, sends nothing itself (ADR-0006)', async () => {
    const emitted: any[] = [];
    eventBus.once('alert.triggered', (p) => emitted.push(p));
    alertsRepo.getActiveRules.mockResolvedValue([rule({ notify_webhook: 'https://hooks.example/x', endpoint_filter: '/pay' })]);
    alertsRepo.getWindowStats.mockResolvedValue(breaching);
    await worker.evaluateRules();
    expect(alertsRepo.getWindowStats).toHaveBeenCalledWith(PROJECT_A, '/pay', 5);
    expect(alertsRepo.recordEvaluation).toHaveBeenCalledWith(1, 6);
    expect(alertsRepo.transition).toHaveBeenCalledWith(
      expect.objectContaining({ id: 1 }),
      'ok',
      'firing',
      expect.stringContaining('6.00%'),
      6,
      expect.anything(),
      false, // no remediation hook
    );
    expect(payloadOf('alert.realtime')).toMatchObject({ alertRuleId: 1, projectId: PROJECT_A, severity: 'critical' });
    expect(payloadOf('alert.webhook')).toEqual({
      url: 'https://hooks.example/x',
      body: expect.objectContaining({
        text: expect.stringContaining('Alert: r.'),
        status: 'triggered',
        value: 6,
        projectId: PROJECT_A,
        rule: expect.objectContaining({ id: 1, condition: 'error_rate_high', threshold: 5, windowMinutes: 5 }),
      }),
    });
    // Delivery is the relay's job, after the commit.
    expect(emitted).toEqual([]);
    expect(sendWebhook).not.toHaveBeenCalled();
  });

  it('a rule that stays breached does not re-notify every minute (cooldown)', async () => {
    alertsRepo.getActiveRules.mockResolvedValue([rule({ state: 'firing', notify_webhook: 'https://hooks.example/x' })]);
    alertsRepo.getWindowStats.mockResolvedValue(breaching);
    await worker.evaluateRules();
    await worker.evaluateRules();
    expect(alertsRepo.transition).not.toHaveBeenCalled();
    expect(alertsRepo.recordEvaluation).toHaveBeenCalledTimes(2); // still evaluated and visible in the UI
  });

  it('firing → ok when it recovers: one "resolved" event queued', async () => {
    alertsRepo.getActiveRules.mockResolvedValue([rule({ state: 'firing', notify_webhook: 'https://hooks.example/x' })]);
    alertsRepo.getWindowStats.mockResolvedValue(healthy);
    await worker.evaluateRules();
    expect(alertsRepo.transition).toHaveBeenCalledWith(
      expect.anything(),
      'firing',
      'ok',
      expect.stringMatching(/^Resolved: r\./),
      0,
      expect.anything(),
      false, // no remediation hook
    );
    expect(payloadOf('alert.realtime')).toMatchObject({ severity: 'info' });
    expect(payloadOf('alert.webhook').body).toMatchObject({ status: 'resolved' });
  });

  it('rules without a channel queue only the realtime event', async () => {
    alertsRepo.getActiveRules.mockResolvedValue([rule()]);
    alertsRepo.getWindowStats.mockResolvedValue(breaching);
    await worker.evaluateRules();
    expect(queued().map((n) => n.topic)).toEqual(['alert.realtime']);
  });

  it('queues a Slack message and an email to a confirmed member, with a link to the dashboard', async () => {
    alertsRepo.getActiveRules.mockResolvedValue([
      rule({ notify_slack: 'https://hooks.slack.com/services/T/B/x', notify_email: 'oncall@example.com', endpoint_filter: '/pay' }),
    ]);
    alertsRepo.getWindowStats.mockResolvedValue(breaching);
    alertsRepo.isConfirmedMemberEmail.mockResolvedValue(true);
    await worker.evaluateRules();
    expect(alertsRepo.isConfirmedMemberEmail).toHaveBeenCalledWith(PROJECT_A, 'oncall@example.com');
    expect(queued().map((n) => n.topic)).toEqual(['alert.realtime', 'alert.slack', 'alert.email']);
    expect(payloadOf('alert.slack')).toEqual({
      url: 'https://hooks.slack.com/services/T/B/x',
      text: expect.stringMatching(/^:rotating_light: Alert: r\. .*\n<http.*\/alerts\|Open alerts in ApexMonitor>$/s),
    });
    expect(payloadOf('alert.email')).toMatchObject({ to: 'oncall@example.com', subject: '[Firing] r' });
    expect(payloadOf('alert.email').text).toContain('Rule: r on /pay');
  });

  it('skips the email when the address is no longer a confirmed member (checked at send time)', async () => {
    alertsRepo.getActiveRules.mockResolvedValue([rule({ notify_email: 'left@example.com' })]);
    alertsRepo.getWindowStats.mockResolvedValue(breaching);
    alertsRepo.isConfirmedMemberEmail.mockResolvedValue(false);
    await worker.evaluateRules();
    expect(queued().map((n) => n.topic)).toEqual(['alert.realtime']);
  });

  // Traffic stopping is often the outage itself: no data must neither clear an alert nor raise one.
  it('no traffic keeps every rule in its state and sends nothing', async () => {
    alertsRepo.getActiveRules.mockResolvedValue([rule(), rule({ id: 2, state: 'firing' })]);
    alertsRepo.getWindowStats.mockResolvedValue({ totalRequests: 0, totalErrors: 0, p99Ms: null });
    await worker.evaluateRules();
    expect(alertsRepo.transition).not.toHaveBeenCalled();
    // Still recorded, so the UI shows "no traffic" as the last check.
    expect(alertsRepo.recordEvaluation).toHaveBeenCalledWith(2, null);
  });

  it('one failing rule does not stop the others; repository failures are contained', async () => {
    alertsRepo.getActiveRules.mockRejectedValueOnce(new Error('pg down'));
    await expect(worker.evaluateRules()).resolves.toBe(false); // the pass failed as a whole
    alertsRepo.getActiveRules.mockResolvedValue([rule({ id: 1 }), rule({ id: 2, notify_webhook: 'https://hooks.example/x' })]);
    alertsRepo.getWindowStats.mockRejectedValueOnce(new Error('mongo down')).mockResolvedValue(breaching);
    await expect(worker.evaluateRules()).resolves.toBe(true); // one rule failed, the pass completed
    expect(alertsRepo.transition).toHaveBeenCalledWith(
      expect.objectContaining({ id: 2 }),
      'ok',
      'firing',
      expect.any(String),
      6,
      expect.anything(),
      false, // no remediation hook
    );
  });

  it('a slow pass never overlaps the next one', async () => {
    let release!: () => void;
    alertsRepo.getActiveRules.mockImplementationOnce(
      () =>
        new Promise((r) => {
          release = () => r([]);
        }),
    );
    const first = worker.evaluateRules();
    await worker.evaluateRules(); // skipped while the first is running
    expect(alertsRepo.getActiveRules).toHaveBeenCalledTimes(1);
    release();
    await first;
  });
});

describe('OutboxRelay (ADR-0006)', () => {
  type Msg = { id: number; topic: string; projectId: string | null; payload: Record<string, unknown>; attempts: number };
  const fakeStore = (batches: Msg[][]) => ({
    claim: vi.fn(async () => batches.shift() ?? []),
    markDelivered: vi.fn(async () => undefined),
    markFailed: vi.fn(async (m: Msg, _e: string, permanent: boolean) =>
      permanent || m.attempts >= OUTBOX_MAX_ATTEMPTS ? 'failed' : 'retry',
    ),
    deleteOldDelivered: vi.fn(async () => 0),
  });
  const msg = (o: Partial<Msg> = {}): Msg => ({ id: 1, topic: 'alert.webhook', projectId: PROJECT_A, payload: {}, attempts: 1, ...o });

  it('delivers each claimed row once and marks it delivered', async () => {
    const store = fakeStore([[msg({ id: 1 }), msg({ id: 2, topic: 'alert.realtime' })]]);
    const handled: number[] = [];
    const relay = new OutboxRelay(
      { 'alert.webhook': async (m) => void handled.push(m.id), 'alert.realtime': async (m) => void handled.push(m.id) },
      store as never,
    );
    expect(await relay.runOnce()).toBe(2);
    expect(handled).toEqual([1, 2]);
    expect(store.markDelivered.mock.calls.map((c) => c[0])).toEqual([1, 2]);
  });

  it('a failing row is retried later and does not block the others', async () => {
    const store = fakeStore([[msg({ id: 1 }), msg({ id: 2 })]]);
    const relay = new OutboxRelay(
      {
        'alert.webhook': async (m) => {
          if (m.id === 1) throw new Error('HTTP 503');
        },
      },
      store as never,
    );
    expect(await relay.runOnce()).toBe(1);
    expect(store.markFailed).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }), 'HTTP 503', false);
    expect(store.markDelivered).toHaveBeenCalledWith(2);
  });

  it('permanent errors and unknown topics fail the row without retrying', async () => {
    const store = fakeStore([[msg({ id: 1 }), msg({ id: 2, topic: 'nope' })]]);
    const relay = new OutboxRelay(
      {
        'alert.webhook': async () => {
          throw new PermanentDeliveryError('unsafe URL');
        },
      },
      store as never,
    );
    await relay.runOnce();
    expect(store.markFailed).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }), 'unsafe URL', true);
    expect(store.markFailed).toHaveBeenCalledWith(expect.objectContaining({ id: 2 }), expect.stringContaining('No handler'), true);
  });

  it('keeps claiming while full batches come back', async () => {
    const full = Array.from({ length: 50 }, (_, i) => msg({ id: i + 1 }));
    const store = fakeStore([full, [msg({ id: 51 })]]);
    const relay = new OutboxRelay({ 'alert.webhook': async () => undefined }, store as never);
    expect(await relay.runOnce()).toBe(51);
    expect(store.claim).toHaveBeenCalledTimes(2);
  });

  it('backs off 30 s, 1 min, 2 min … capped at 1 h', () => {
    expect([1, 2, 3, 4, 7, 8, 9, 20].map(outboxRetryDelaySeconds)).toEqual([30, 60, 120, 240, 1920, 3600, 3600, 3600]);
  });

  it('alert.webhook goes through the SSRF-guarded sender with the event id header; refused URLs are permanent (KI-6)', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    sendWebhook.mockReset();
    sendWebhook.mockResolvedValueOnce(200);
    const payload = { url: 'https://hooks.example/x', body: { eventId: 41, status: 'triggered' } };
    await defaultOutboxHandlers['alert.webhook'](msg({ payload }));
    expect(sendWebhook).toHaveBeenCalledWith('https://hooks.example/x', payload.body, { headers: { 'x-apexmonitor-event-id': '41' } });

    sendWebhook.mockRejectedValueOnce(new UnsafeWebhookError('Webhook URL must use https'));
    await expect(
      defaultOutboxHandlers['alert.webhook'](msg({ payload: { ...payload, url: 'http://169.254.169.254/' } })),
    ).rejects.toBeInstanceOf(PermanentDeliveryError);
    sendWebhook.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    await expect(defaultOutboxHandlers['alert.webhook'](msg({ payload }))).rejects.not.toBeInstanceOf(PermanentDeliveryError);
    expect(fetchSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('alert.webhook reads the event id from the row (new shape) and puts it in the body', async () => {
    sendWebhook.mockReset();
    sendWebhook.mockResolvedValueOnce(200);
    await defaultOutboxHandlers['alert.webhook'](
      msg({ payload: { url: 'https://hooks.example/x', eventId: 42, body: { status: 'triggered' } } }),
    );
    expect(sendWebhook).toHaveBeenCalledWith(
      'https://hooks.example/x',
      { status: 'triggered', eventId: 42 },
      { headers: { 'x-apexmonitor-event-id': '42' } },
    );
  });

  it('alert.slack posts Slack-shaped JSON through the guarded sender; refused URLs are permanent', async () => {
    sendWebhook.mockReset();
    sendWebhook.mockResolvedValueOnce(200);
    const payload = { url: 'https://hooks.slack.com/services/T/B/x', text: 'Alert: r.', eventId: 7 };
    await defaultOutboxHandlers['alert.slack'](msg({ topic: 'alert.slack', payload }));
    expect(sendWebhook).toHaveBeenCalledWith(payload.url, { text: 'Alert: r.' }, { headers: { 'x-apexmonitor-event-id': '7' } });
    sendWebhook.mockRejectedValueOnce(new UnsafeWebhookError('nope'));
    await expect(defaultOutboxHandlers['alert.slack'](msg({ topic: 'alert.slack', payload }))).rejects.toBeInstanceOf(
      PermanentDeliveryError,
    );
  });

  it('alert.email sends only to, subject and text through the mail transport', async () => {
    const sent: unknown[] = [];
    setMailTransport({ kind: 'log', send: async (m) => void sent.push(m) });
    await defaultOutboxHandlers['alert.email'](
      msg({ topic: 'alert.email', payload: { to: 'a@example.com', subject: '[Firing] r', text: 'body', eventId: 7 } }),
    );
    expect(sent).toEqual([{ to: 'a@example.com', subject: '[Firing] r', text: 'body' }]);
    setMailTransport(undefined);
  });

  it('alert.realtime emits the alert to websocket clients', async () => {
    const emitted: any[] = [];
    eventBus.once('alert.triggered', (p) => emitted.push(p));
    await defaultOutboxHandlers['alert.realtime'](
      msg({
        topic: 'alert.realtime',
        payload: { eventId: 41, alertRuleId: 1, projectId: PROJECT_A, message: 'Alert: r.', severity: 'critical' },
      }),
    );
    expect(emitted).toEqual([{ alertRuleId: 1, projectId: PROJECT_A, message: 'Alert: r.', severity: 'critical' }]);
  });
});

describe('AlertWorker across replicas (KI-20)', () => {
  beforeEach(() => {
    redis.store.delete(ALERT_PASS_LOCK_KEY);
    Object.values(alertsRepo).forEach((f) => f.mockReset());
    alertsRepo.getActiveRules.mockResolvedValue([]);
  });

  it('only one replica runs each pass: the first takes the lock, the others skip', async () => {
    const a = new AlertWorker();
    const b = new AlertWorker();
    expect(await a.evaluateRules()).toBe(true);
    expect(await b.evaluateRules()).toBe(false);
    expect(alertsRepo.getActiveRules).toHaveBeenCalledTimes(1);
    expect(redis.ttl.get(ALERT_PASS_LOCK_KEY)).toBeUndefined(); // PX expiry, see below
    expect(redis.set).toHaveBeenCalledWith(ALERT_PASS_LOCK_KEY, expect.any(String), 'PX', 55_000, 'NX');
  });

  it('once the lock expires, the next pass runs on whichever replica gets there first', async () => {
    const b = new AlertWorker();
    await new AlertWorker().evaluateRules();
    redis.store.delete(ALERT_PASS_LOCK_KEY); // expired
    expect(await b.evaluateRules()).toBe(true);
  });
});
