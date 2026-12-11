import crypto from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { api, confirmEmail, createIngestKey, logEntry, mongoCount, pgQuery, registerTenant, Tenant, waitFor } from './harness';

const uniq = () => `x${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;

interface OutboxRow {
  id: string;
  topic: string;
  payload: any;
  attempts: number;
  delivered_at: Date | null;
  failed_at: Date | null;
  available_at: Date;
  last_error: string | null;
}

describe('transactional outbox for alert notifications (real Postgres, ADR-0006)', () => {
  let t: Tenant;
  let key: string;

  beforeAll(async () => {
    t = await registerTenant('outbox');
    await confirmEmail(t); // webhooks need a confirmed account
    key = (await createIngestKey(t)).key;
  });

  const evaluate = async () => {
    const { AlertWorker } = await import('@workers/alert.worker');
    await new AlertWorker({ singleton: false }).evaluateRules();
  };
  const breachingRule = async (webhook: string | null) => {
    const endpoint = `/outbox/${uniq()}`;
    const res = await api('POST', '/api/v1/alerts/rules', {
      token: t.accessToken,
      body: {
        projectId: t.projectId,
        name: `Errors ${endpoint}`,
        conditionType: 'error_rate_high',
        threshold: 10,
        windowMinutes: 5,
        endpointFilter: endpoint,
        ...(webhook ? { notifyWebhook: webhook } : {}),
      },
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const logs = Array.from({ length: 4 }, () => logEntry({ endpoint, statusCode: 500, timestamp: new Date().toISOString() }));
    expect((await api('POST', '/api/v1/ingest', { apiKey: key, body: { logs } })).status).toBe(202);
    await waitFor(async () => (await mongoCount('api_logs', { projectId: t.projectId, endpoint })) === 4, { label: 'raw logs' });
    return res.body.data.rule as { id: number };
  };
  const rowsFor = (ruleId: number) =>
    pgQuery<OutboxRow>(
      `SELECT * FROM outbox WHERE project_id = $1 AND ((payload->>'alertRuleId')::int = $2 OR (payload->'body'->'rule'->>'id')::int = $2) ORDER BY id`,
      [t.projectId, ruleId],
    );
  const relayWith = async (handlers: Record<string, (m: any) => Promise<void>>) => {
    const { OutboxRelay } = await import('@workers/outbox.relay');
    return new OutboxRelay(handlers);
  };

  it('a firing rule commits its event together with a realtime row and a webhook row carrying the event id', async () => {
    const rule = await breachingRule('https://hooks.example/alerts');
    await evaluate();
    const [event] = await pgQuery<{ id: string }>('SELECT id FROM alert_events WHERE alert_rule_id = $1', [rule.id]);
    const rows = await rowsFor(rule.id);
    expect(rows.map((r) => r.topic).sort()).toEqual(['alert.realtime', 'alert.webhook']);
    const realtime = rows.find((r) => r.topic === 'alert.realtime')!;
    const webhook = rows.find((r) => r.topic === 'alert.webhook')!;
    expect(realtime.payload).toMatchObject({
      eventId: Number(event.id),
      alertRuleId: rule.id,
      projectId: t.projectId,
      severity: 'critical',
    });
    expect(webhook.payload).toMatchObject({
      url: 'https://hooks.example/alerts',
      eventId: Number(event.id),
      body: { status: 'triggered', projectId: t.projectId },
    });
    expect(rows.every((r) => r.delivered_at === null && r.attempts === 0)).toBe(true);
  });

  it('if the notifications cannot be stored, the state change and event are rolled back too', async () => {
    const rule = await breachingRule('https://hooks.example/alerts');
    // Make the outbox refuse webhook rows, as a failure in the middle of the statement.
    await pgQuery(`ALTER TABLE outbox ADD CONSTRAINT outbox_test_reject CHECK (topic <> 'alert.webhook') NOT VALID`);
    try {
      await evaluate();
    } finally {
      await pgQuery('ALTER TABLE outbox DROP CONSTRAINT outbox_test_reject');
    }
    expect((await pgQuery<{ state: string }>('SELECT state FROM alert_rules WHERE id = $1', [rule.id]))[0].state).toBe('ok');
    expect(await pgQuery('SELECT id FROM alert_events WHERE alert_rule_id = $1', [rule.id])).toEqual([]);
    expect(await rowsFor(rule.id)).toEqual([]);

    // Next pass (outbox healthy again) fires normally.
    await evaluate();
    expect((await rowsFor(rule.id)).length).toBe(2);
  });

  it('the relay delivers, retries a failed webhook later, and records the error', async () => {
    const rule = await breachingRule('https://hooks.example/flaky');
    await evaluate();
    const { eventBus } = await import('@events/event-bus');
    const emitted: unknown[] = [];
    const listener = (p: { alertRuleId: number }) => {
      if (p.alertRuleId === rule.id) emitted.push(p);
    };
    eventBus.on('alert.triggered', listener);

    const sent: number[] = [];
    let fail = true;
    const { defaultOutboxHandlers } = await import('@workers/outbox.relay');
    const relay = await relayWith({
      'alert.realtime': defaultOutboxHandlers['alert.realtime'],
      'alert.webhook': async (m) => {
        if (fail) throw new Error('Webhook responded with HTTP 503');
        sent.push(m.payload.eventId);
      },
    });

    await relay.runOnce();
    let rows = await rowsFor(rule.id);
    const webhook = () => rows.find((r) => r.topic === 'alert.webhook')!;
    expect(rows.find((r) => r.topic === 'alert.realtime')!.delivered_at).not.toBeNull();
    expect(emitted).toHaveLength(1);
    expect(webhook()).toMatchObject({ attempts: 1, delivered_at: null, failed_at: null, last_error: 'Webhook responded with HTTP 503' });
    const waitSeconds = (webhook().available_at.getTime() - Date.now()) / 1000;
    expect(waitSeconds).toBeGreaterThan(20);
    expect(waitSeconds).toBeLessThanOrEqual(31);

    await relay.runOnce(); // not due yet: nothing happens
    expect((await rowsFor(rule.id)).find((r) => r.topic === 'alert.webhook')!.attempts).toBe(1);

    fail = false;
    await pgQuery(`UPDATE outbox SET available_at = NOW() WHERE id = $1`, [webhook().id]);
    await relay.runOnce();
    rows = await rowsFor(rule.id);
    expect(webhook()).toMatchObject({ attempts: 2, failed_at: null, last_error: null });
    expect(webhook().delivered_at).not.toBeNull();
    expect(sent).toEqual([webhook().payload.eventId]);
    expect(emitted).toHaveLength(1); // the realtime event was not repeated by the webhook retry
    eventBus.off('alert.triggered', listener);
  });

  it('two relays (two replicas) deliver every row exactly once', async () => {
    const marker = uniq();
    await pgQuery(
      `INSERT INTO outbox (topic, project_id, payload)
       SELECT 'test.count', $1, jsonb_build_object('marker', $2::text, 'n', n) FROM generate_series(1, 120) n`,
      [t.projectId, marker],
    );
    const seen: number[] = [];
    const handler = async (m: any) => {
      if (m.payload.marker !== marker) return;
      await new Promise((r) => setTimeout(r, Math.random() * 3));
      seen.push(m.payload.n);
    };
    const [a, b] = [await relayWith({ 'test.count': handler }), await relayWith({ 'test.count': handler })];
    await Promise.all([a.runOnce(), b.runOnce(), a.runOnce(), b.runOnce()]);
    expect(seen.length).toBe(120);
    expect(new Set(seen).size).toBe(120);
    const left = await pgQuery(`SELECT id FROM outbox WHERE payload->>'marker' = $1 AND delivered_at IS NULL`, [marker]);
    expect(left).toEqual([]);
  });

  it('a replica that dies mid-delivery loses its lease, and another one delivers the row', async () => {
    const marker = uniq();
    await pgQuery(`INSERT INTO outbox (topic, project_id, payload) VALUES ('test.lease', $1, jsonb_build_object('marker', $2::text))`, [
      t.projectId,
      marker,
    ]);
    const { OutboxStore } = await import('@shared/outbox/outbox');
    // Replica 1 claims it and "crashes" (never marks it).
    const claimed = (await new OutboxStore().claim(500)).filter((m) => m.payload.marker === marker);
    expect(claimed).toHaveLength(1);

    const delivered: string[] = [];
    const relay = await relayWith({ 'test.lease': async (m) => void delivered.push(m.payload.marker) });
    await relay.runOnce();
    expect(delivered).toEqual([]); // still leased

    await pgQuery(`UPDATE outbox SET locked_until = NOW() - interval '1 second' WHERE id = $1`, [claimed[0].id]);
    await relay.runOnce();
    expect(delivered).toEqual([marker]);
    const [row] = await pgQuery<OutboxRow>('SELECT attempts, delivered_at FROM outbox WHERE id = $1', [claimed[0].id]);
    expect(row.attempts).toBe(2);
    expect(row.delivered_at).not.toBeNull();
  });

  it('a webhook URL the SSRF guard refuses fails the row at once, without retries (KI-6)', async () => {
    const rule = await breachingRule(null);
    await evaluate();
    const [event] = await pgQuery<{ id: string }>('SELECT id FROM alert_events WHERE alert_rule_id = $1', [rule.id]);
    // Only this row may be delivered by the real handlers (no network calls for earlier tests' rows).
    await pgQuery(`UPDATE outbox SET delivered_at = NOW() WHERE delivered_at IS NULL AND failed_at IS NULL`);
    await pgQuery(
      `INSERT INTO outbox (topic, project_id, payload) VALUES ('alert.webhook', $1, jsonb_build_object('url', 'http://169.254.169.254/latest', 'body', jsonb_build_object('eventId', $2::int, 'rule', jsonb_build_object('id', $3::int))))`,
      [t.projectId, Number(event.id), rule.id],
    );
    const { OutboxRelay } = await import('@workers/outbox.relay');
    await new OutboxRelay().runOnce(); // the real handlers
    const webhook = (await rowsFor(rule.id)).find((r) => r.topic === 'alert.webhook')!;
    expect(webhook.failed_at).not.toBeNull();
    expect(webhook.attempts).toBe(1);
    expect(webhook.last_error).toContain('https');
  });
});
