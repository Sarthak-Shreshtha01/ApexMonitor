import crypto from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { api, confirmEmail, createIngestKey, logEntry, mongoCount, pgQuery, registerTenant, Tenant, waitFor } from './harness';

// Unique path segments start with a letter so they are never mistaken for ids.
const uniq = () => `x${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;

describe('alert rules and evaluation (real stack, KI-18)', () => {
  let t: Tenant;
  let key: string;

  beforeAll(async () => {
    t = await registerTenant('alerts');
    await confirmEmail(t);
    key = (await createIngestKey(t)).key;
  });

  const evaluate = async () => {
    const { AlertWorker } = await import('@workers/alert.worker');
    // singleton: false — these tests run passes back to back; the pass lock is tested in replicas.int.test.ts
    await new AlertWorker({ singleton: false }).evaluateRules();
  };
  const createRule = async (body: Record<string, unknown>) => {
    const res = await api('POST', '/api/v1/alerts/rules', { token: t.accessToken, body: { projectId: t.projectId, ...body } });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body.data.rule;
  };
  const ruleRow = async (id: number) =>
    (await pgQuery('SELECT state, last_value, last_triggered_at, last_resolved_at FROM alert_rules WHERE id = $1', [id]))[0];
  const events = async (id: number) =>
    pgQuery<{ kind: string; value: number }>('SELECT kind, value FROM alert_events WHERE alert_rule_id = $1 ORDER BY id', [id]);

  it('create, list, update and delete rules through the API', async () => {
    const rule = await createRule({
      name: 'Errors',
      conditionType: 'error_rate_high',
      threshold: 5,
      notifyWebhook: 'https://hooks.example.com/x',
    });
    expect(rule).toMatchObject({
      name: 'Errors',
      windowMinutes: 5,
      isActive: true,
      state: 'ok',
      notifyWebhook: 'https://hooks.example.com/x',
    });

    const list = await api('GET', `/api/v1/alerts/rules?projectId=${t.projectId}`, { token: t.accessToken });
    expect(list.body.data.rules.map((r: any) => r.id)).toContain(rule.id);

    const patched = await api('PATCH', `/api/v1/alerts/rules/${rule.id}?projectId=${t.projectId}`, {
      token: t.accessToken,
      body: { threshold: 20, isActive: false },
    });
    expect(patched.status).toBe(200);
    expect(patched.body.data.rule).toMatchObject({ threshold: 20, isActive: false, name: 'Errors' });

    expect((await api('DELETE', `/api/v1/alerts/rules/${rule.id}?projectId=${t.projectId}`, { token: t.accessToken })).status).toBe(204);
    expect((await api('DELETE', `/api/v1/alerts/rules/${rule.id}?projectId=${t.projectId}`, { token: t.accessToken })).status).toBe(404);
  });

  it('channels: unconfirmed accounts are refused; email only to confirmed members; a firing rule queues Slack and email', async () => {
    const fresh = await registerTenant('alerts-unconfirmed');
    const refused = await api('POST', '/api/v1/alerts/rules', {
      token: fresh.accessToken,
      body: {
        projectId: fresh.projectId,
        name: 'x',
        conditionType: 'error_rate_high',
        threshold: 5,
        notifySlack: 'https://hooks.slack.com/services/T/B/x',
      },
    });
    expect(refused.status).toBe(403);
    expect(refused.body.error).toBe('EMAIL_NOT_VERIFIED');

    const stranger = await api('POST', '/api/v1/alerts/rules', {
      token: t.accessToken,
      body: { projectId: t.projectId, name: 'x', conditionType: 'error_rate_high', threshold: 5, notifyEmail: fresh.email },
    });
    expect(stranger.status).toBe(400);

    const endpoint = `/chan/${uniq()}`;
    const rule = await createRule({
      name: 'Channels',
      conditionType: 'error_rate_high',
      threshold: 10,
      endpointFilter: endpoint,
      notifyEmail: t.email.toUpperCase(),
      notifySlack: 'https://hooks.slack.com/services/T000/B000/xyz',
    });
    expect(rule).toMatchObject({ notifyEmail: t.email.toLowerCase(), notifySlack: 'https://hooks.slack.com/services/T000/B000/xyz' });

    const now = new Date().toISOString();
    const logs = Array.from({ length: 4 }, () => logEntry({ endpoint, statusCode: 500, timestamp: now }));
    expect((await api('POST', '/api/v1/ingest', { apiKey: key, body: { logs } })).status).toBe(202);
    await waitFor(async () => (await mongoCount('api_logs', { projectId: t.projectId, endpoint })) === 4, { label: 'raw logs' });
    await evaluate();

    const [event] = await pgQuery<{ id: number }>('SELECT id FROM alert_events WHERE alert_rule_id = $1', [rule.id]);
    const queued = await pgQuery<{ topic: string; payload: any }>(
      `SELECT topic, payload FROM outbox WHERE project_id = $1 AND (payload->>'eventId')::int = $2 ORDER BY id`,
      [t.projectId, event.id],
    );
    expect(queued.map((q) => q.topic)).toEqual(['alert.realtime', 'alert.slack', 'alert.email']);
    expect(queued[2].payload).toMatchObject({ to: t.email.toLowerCase(), subject: '[Firing] Channels' });
  });

  it("another tenant can neither see nor change this project's rules", async () => {
    const rule = await createRule({ name: 'Private', conditionType: 'error_rate_high', threshold: 50 });
    const other = await registerTenant('alerts-other');
    expect((await api('GET', `/api/v1/alerts/rules?projectId=${t.projectId}`, { token: other.accessToken })).status).toBe(403);
    // Using their own project id with our rule id finds nothing.
    expect(
      (
        await api('PATCH', `/api/v1/alerts/rules/${rule.id}?projectId=${other.projectId}`, {
          token: other.accessToken,
          body: { name: 'pwned' },
        })
      ).status,
    ).toBe(404);
    expect((await api('DELETE', `/api/v1/alerts/rules/${rule.id}?projectId=${other.projectId}`, { token: other.accessToken })).status).toBe(
      404,
    );
    expect(await ruleRow(rule.id)).toBeDefined();
  });

  it('a p99 rule fires once from raw logs in its window, and does not re-notify while still breached', async () => {
    const endpoint = `/slow/${uniq()}`;
    const rule = await createRule({
      name: 'Slow checkout',
      conditionType: 'latency_p99_high',
      threshold: 500,
      windowMinutes: 10,
      endpointFilter: endpoint,
    });
    const now = new Date().toISOString();
    const logs = Array.from({ length: 10 }, () => logEntry({ endpoint, latencyMs: 1200, timestamp: now }));
    expect((await api('POST', '/api/v1/ingest', { apiKey: key, body: { logs } })).status).toBe(202);
    await waitFor(async () => (await mongoCount('api_logs', { projectId: t.projectId, endpoint })) === 10, { label: 'raw logs' });

    await evaluate();
    const fired = await ruleRow(rule.id);
    expect(fired.state).toBe('firing');
    expect(fired.last_value).toBeCloseTo(1200, -1); // Mongo $percentile (approximate)
    expect(fired.last_triggered_at).not.toBeNull();

    await evaluate();
    await evaluate();
    expect((await events(rule.id)).map((e) => e.kind)).toEqual(['triggered']);

    const history = await api('GET', `/api/v1/alerts/events?projectId=${t.projectId}&ruleId=${rule.id}`, { token: t.accessToken });
    expect(history.body.data.events).toEqual([expect.objectContaining({ ruleId: rule.id, kind: 'triggered', ruleName: 'Slow checkout' })]);
    expect(history.body.data.events[0].message).toContain('P99 latency');
  });

  it('a firing rule resolves once its window is healthy, with one "resolved" event', async () => {
    const endpoint = `/quiet/${uniq()}`;
    const rule = await createRule({
      name: 'Errors on quiet path',
      conditionType: 'error_rate_high',
      threshold: 10,
      windowMinutes: 5,
      endpointFilter: endpoint,
    });
    // Healthy traffic in the window, rule currently firing (e.g. from an earlier incident).
    const now = new Date().toISOString();
    expect(
      (
        await api('POST', '/api/v1/ingest', {
          apiKey: key,
          body: { logs: Array.from({ length: 5 }, () => logEntry({ endpoint, statusCode: 200, timestamp: now })) },
        })
      ).status,
    ).toBe(202);
    await waitFor(async () => (await mongoCount('api_logs', { projectId: t.projectId, endpoint })) === 5, { label: 'healthy logs' });
    await pgQuery(`UPDATE alert_rules SET state = 'firing' WHERE id = $1`, [rule.id]);

    await evaluate();
    await evaluate();
    const resolved = await ruleRow(rule.id);
    expect(resolved.state).toBe('ok');
    expect(resolved.last_resolved_at).not.toBeNull();
    expect(await events(rule.id)).toEqual([{ kind: 'resolved', value: 0 }]);
  });

  // Traffic stopping is often the outage itself, so it must not clear an alert (or raise one).
  it('a firing rule stays firing when its window has no traffic, and sends nothing', async () => {
    const rule = await createRule({
      name: 'Errors on a silent path',
      conditionType: 'error_rate_high',
      threshold: 10,
      windowMinutes: 5,
      endpointFilter: `/silent/${uniq()}`,
    });
    await pgQuery(`UPDATE alert_rules SET state = 'firing' WHERE id = $1`, [rule.id]);

    await evaluate();
    const row = await ruleRow(rule.id);
    expect(row.state).toBe('firing');
    expect(row.last_value).toBeNull(); // shown as "no traffic"
    expect(await events(rule.id)).toEqual([]);
  });

  it('an error-rate rule fires on errors in its window; changing its threshold re-arms it', async () => {
    const endpoint = `/errors/${uniq()}`;
    const rule = await createRule({
      name: 'Error burst',
      conditionType: 'error_rate_high',
      threshold: 20,
      windowMinutes: 5,
      endpointFilter: endpoint,
    });
    const now = new Date().toISOString();
    const logs = [
      ...Array.from({ length: 3 }, () => logEntry({ endpoint, statusCode: 500, timestamp: now })),
      logEntry({ endpoint, statusCode: 200, timestamp: now }),
    ];
    expect((await api('POST', '/api/v1/ingest', { apiKey: key, body: { logs } })).status).toBe(202);
    await waitFor(async () => (await mongoCount('api_logs', { projectId: t.projectId, endpoint })) === 4, { label: 'error logs' });

    await evaluate();
    expect((await ruleRow(rule.id)).state).toBe('firing');
    expect((await events(rule.id))[0]).toEqual({ kind: 'triggered', value: 75 });

    await api('PATCH', `/api/v1/alerts/rules/${rule.id}?projectId=${t.projectId}`, { token: t.accessToken, body: { threshold: 90 } });
    expect((await ruleRow(rule.id)).state).toBe('ok'); // re-armed, nothing sent for the edit itself
    await evaluate();
    expect((await ruleRow(rule.id)).state).toBe('ok'); // 75% is under the new 90% threshold
  });

  it('inactive rules are not evaluated', async () => {
    const endpoint = `/off/${uniq()}`;
    const rule = await createRule({
      name: 'Off',
      conditionType: 'error_rate_high',
      threshold: 1,
      endpointFilter: endpoint,
      isActive: false,
    });
    expect(
      (
        await api('POST', '/api/v1/ingest', {
          apiKey: key,
          body: { logs: [logEntry({ endpoint, statusCode: 500, timestamp: new Date().toISOString() })] },
        })
      ).status,
    ).toBe(202);
    await waitFor(async () => (await mongoCount('api_logs', { projectId: t.projectId, endpoint })) === 1, { label: 'log' });
    await evaluate();
    expect(await ruleRow(rule.id)).toMatchObject({ state: 'ok', last_value: null });
  });

  it('an SLO burn-rate rule fires from hourly metrics and its remediation runs once, in dry run', async () => {
    const endpoint = `/burn/${uniq()}`;
    const slo = await api('POST', '/api/v1/slos', {
      token: t.accessToken,
      body: { projectId: t.projectId, name: `Burn ${endpoint}`, kind: 'availability', method: 'GET', endpoint, target: 99, windowDays: 7 },
    });
    expect(slo.status).toBe(201);
    const rule = await createRule({
      name: 'Burning',
      conditionType: 'slo_burn_rate',
      threshold: 10,
      windowMinutes: 60,
      sloId: slo.body.data.slo.id,
      remediationUrl: 'https://deploy.example.com/hooks/rollback',
      remediationCooldownMinutes: 60,
    });
    expect(rule).toMatchObject({ sloId: slo.body.data.slo.id, remediationDryRun: true, endpointFilter: null });

    // Half of the requests fail with 5xx: 50× the 1% the objective allows, over both 1h and 6h.
    const now = new Date().toISOString();
    const logs = Array.from({ length: 20 }, (_, i) => logEntry({ method: 'GET', endpoint, statusCode: i % 2 ? 503 : 200, timestamp: now }));
    expect((await api('POST', '/api/v1/ingest', { apiKey: key, body: { logs } })).status).toBe(202);
    await waitFor(
      async () =>
        Number(
          (
            await pgQuery('SELECT COALESCE(SUM(request_count),0) AS n FROM hourly_metrics WHERE project_id = $1 AND endpoint = $2', [
              t.projectId,
              endpoint,
            ])
          )[0].n,
        ) === 20,
      { label: 'hourly metrics' },
    );
    await evaluate();
    expect(await ruleRow(rule.id)).toMatchObject({ state: 'firing' });
    const [event] = await pgQuery<{ id: number; message: string }>('SELECT id, message FROM alert_events WHERE alert_rule_id = $1', [
      rule.id,
    ]);
    expect(event.message).toContain('is burning its error budget at 50.0× (1h)');
    const [stamped] = await pgQuery<{ last_remediated_at: Date | null }>('SELECT last_remediated_at FROM alert_rules WHERE id = $1', [
      rule.id,
    ]);
    expect(stamped.last_remediated_at).not.toBeNull();

    const { OutboxRelay } = await import('@workers/outbox.relay');
    await waitFor(
      async () => {
        await new OutboxRelay().runOnce();
        return (await pgQuery('SELECT 1 FROM remediation_runs WHERE alert_event_id = $1', [event.id])).length === 1;
      },
      { label: 'remediation run' },
    );
    const runs = await api('GET', `/api/v1/alerts/remediations?projectId=${t.projectId}`, { token: t.accessToken });
    expect(runs.body.data.runs[0]).toMatchObject({
      ruleId: rule.id,
      eventId: Number(event.id),
      dryRun: true,
      status: 'dry_run',
      url: 'https://deploy.example.com/hooks/rollback',
    });

    // Resolve and fire again inside the cooldown: a new event, but no second remediation.
    await pgQuery(`UPDATE alert_rules SET state = 'ok' WHERE id = $1`, [rule.id]);
    await evaluate();
    const [again] = await pgQuery<{ id: number }>('SELECT id FROM alert_events WHERE alert_rule_id = $1 ORDER BY id DESC LIMIT 1', [
      rule.id,
    ]);
    expect(Number(again.id)).not.toBe(Number(event.id));
    const queued = await pgQuery(`SELECT 1 FROM outbox WHERE topic = 'alert.remediation' AND (payload->>'eventId')::int = $1`, [again.id]);
    expect(queued).toHaveLength(0);
  });
});
