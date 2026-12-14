import { beforeAll, describe, expect, it } from 'vitest';
import { config } from '@config';
import {
  AGGREGATE_RETENTION_DAYS,
  ALERT_EVENT_RETENTION_DAYS,
  INSIGHT_RETENTION_DAYS,
  LOG_RETENTION_DAYS,
  RUM_RAW_EVENT_RETENTION_DAYS,
} from '@shared/constants/retention';
import { api, pgQuery, registerTenant, Tenant, waitFor } from './harness';

const DAY_S = 86_400;

async function ttlSeconds(collection: string, field: string): Promise<number | undefined> {
  const mongoose = (await import('mongoose')).default;
  const indexes = await mongoose.connection.db!.collection(collection).indexes();
  return indexes.find((i) => i.key[field] === 1 && i.expireAfterSeconds !== undefined)?.expireAfterSeconds;
}

// KI-53: the retention the product states is the retention Mongo enforces.
describe('data retention (real stack)', () => {
  let t: Tenant;
  beforeAll(async () => {
    t = await registerTenant('retention'); // also boots the app and its Mongo connection
  });

  it('request logs expire after LOG_RETENTION_DAYS, raw browser events after RUM_RAW_EVENT_RETENTION_DAYS', async () => {
    // Indexes are built in the background when the models load.
    await waitFor(async () => (await ttlSeconds('api_logs', 'timestamp')) !== undefined, { label: 'api_logs TTL index' });
    expect(await ttlSeconds('api_logs', 'timestamp')).toBe(LOG_RETENTION_DAYS * DAY_S);
    await waitFor(async () => (await ttlSeconds('rum_raw_events', 'ingestedAt')) !== undefined, { label: 'rum TTL index' });
    expect(await ttlSeconds('rum_raw_events', 'ingestedAt')).toBe(RUM_RAW_EVENT_RETENTION_DAYS * DAY_S);
  });

  it('every project records the retention that is actually enforced', async () => {
    const created = await api('POST', '/api/v1/projects', { token: t.accessToken, body: { name: 'Second project' } });
    expect(created.status).toBe(201);
    const rows = await pgQuery(
      'SELECT p.log_retention_days FROM projects p JOIN project_members m ON m.project_id = p.id WHERE m.user_id = $1',
      [t.userId],
    );
    expect(rows).toHaveLength(2);
    expect(rows.every((r: any) => r.log_retention_days === LOG_RETENTION_DAYS)).toBe(true);
  });

  it('the project list reports the ingest limit and plan that ingest actually enforces', async () => {
    const original = config.RATE_LIMIT_RPM;
    config.RATE_LIMIT_RPM = 1234;
    try {
      const free = await api('GET', '/api/v1/projects', { token: t.accessToken });
      expect(free.body.data.projects[0]).toMatchObject({ plan: 'free', rateLimitRpm: 1234 });

      await pgQuery(
        `INSERT INTO subscriptions (user_id, plan_tier) VALUES ($1, 'PRO') ON CONFLICT (user_id) DO UPDATE SET plan_tier = 'PRO'`,
        [t.userId],
      );
      // PRO without a paid period is not in effect (KI-7).
      const unpaid = await api('GET', '/api/v1/projects', { token: t.accessToken });
      expect(unpaid.body.data.projects[0]).toMatchObject({ plan: 'free', rateLimitRpm: 1234 });

      await pgQuery(`UPDATE subscriptions SET current_period_end = NOW() + INTERVAL '1 day' WHERE user_id = $1`, [t.userId]);
      const pro = await api('GET', '/api/v1/projects', { token: t.accessToken });
      expect(pro.body.data.projects[0]).toMatchObject({ plan: 'pro', rateLimitRpm: 12340 });
    } finally {
      config.RATE_LIMIT_RPM = original;
      await pgQuery('DELETE FROM subscriptions WHERE user_id = $1', [t.userId]);
    }
  });
});

// KI-53: Postgres summaries are pruned once they pass their retention; newer rows stay.
describe('pruning Postgres summaries (real stack)', () => {
  let t: Tenant;
  beforeAll(async () => {
    t = await registerTenant('prune');
  });

  const daysAgo = (d: number) => new Date(Date.now() - d * DAY_S * 1000);
  const count = async (sql: string) => Number((await pgQuery(sql, [t.projectId]))[0].n);

  it("deletes only rows older than each table's retention, for every project, in batches", async () => {
    const { pruneExpiredRows } = await import('@workers/retention.worker');
    const { getPg } = await import('@infrastructure/db/postgres');
    const p = t.projectId;
    for (const [age, endpoint] of [
      [AGGREGATE_RETENTION_DAYS + 2, '/old'],
      [AGGREGATE_RETENTION_DAYS - 2, '/kept'],
    ] as const) {
      await pgQuery(`INSERT INTO hourly_metrics (project_id, endpoint, method, hour_bucket) VALUES ($1, $2, 'GET', $3)`, [
        p,
        endpoint,
        daysAgo(age),
      ]);
      await pgQuery(
        `INSERT INTO hourly_rum_metrics (project_id, path, device_type, browser_name, hour_bucket) VALUES ($1, $2, 'desktop', 'Chrome', $3)`,
        [p, endpoint, daysAgo(age)],
      );
    }
    await pgQuery(
      `INSERT INTO insights (project_id, type, message, created_at) VALUES ($1, 'latency_spike', 'old', $2), ($1, 'latency_spike', 'kept', $3)`,
      [p, daysAgo(INSIGHT_RETENTION_DAYS + 1), daysAgo(INSIGHT_RETENTION_DAYS - 1)],
    );
    const [rule] = await pgQuery(
      `INSERT INTO alert_rules (project_id, name, condition_type, threshold) VALUES ($1, 'r', 'error_rate_high', 5) RETURNING id`,
      [p],
    );
    await pgQuery(
      `INSERT INTO alert_events (project_id, alert_rule_id, message, triggered_at) VALUES ($1, $2, 'old', $3), ($1, $2, 'kept', $4)`,
      [p, rule.id, daysAgo(ALERT_EVENT_RETENTION_DAYS + 1), daysAgo(ALERT_EVENT_RETENTION_DAYS - 1)],
    );

    const deleted = await pruneExpiredRows(getPg());
    expect(deleted.hourly_metrics).toBeGreaterThanOrEqual(1);

    expect(await count(`SELECT COUNT(*) AS n FROM hourly_metrics WHERE project_id = $1 AND endpoint = '/old'`)).toBe(0);
    expect(await count(`SELECT COUNT(*) AS n FROM hourly_metrics WHERE project_id = $1 AND endpoint = '/kept'`)).toBe(1);
    expect(await count(`SELECT COUNT(*) AS n FROM hourly_rum_metrics WHERE project_id = $1 AND path = '/old'`)).toBe(0);
    expect(await count(`SELECT COUNT(*) AS n FROM hourly_rum_metrics WHERE project_id = $1 AND path = '/kept'`)).toBe(1);
    expect(await count(`SELECT COUNT(*) AS n FROM insights WHERE project_id = $1 AND message = 'old'`)).toBe(0);
    expect(await count(`SELECT COUNT(*) AS n FROM insights WHERE project_id = $1 AND message = 'kept'`)).toBe(1);
    expect(await count(`SELECT COUNT(*) AS n FROM alert_events WHERE project_id = $1 AND message = 'old'`)).toBe(0);
    expect(await count(`SELECT COUNT(*) AS n FROM alert_events WHERE project_id = $1 AND message = 'kept'`)).toBe(1);

    // A second pass finds nothing more to delete.
    expect(Object.values(await pruneExpiredRows(getPg())).every((n) => n === 0)).toBe(true);
  });

  it('the deletes use the time indexes from migration 0019', async () => {
    for (const [table, index] of [
      ['hourly_metrics', 'idx_hm_hour_bucket'],
      ['hourly_rum_metrics', 'idx_hrm_hour_bucket'],
      ['insights', 'idx_insights_created_at'],
      ['alert_events', 'idx_ae_triggered_at'],
    ]) {
      const rows = await pgQuery(`SELECT 1 FROM pg_indexes WHERE tablename = $1 AND indexname = $2`, [table, index]);
      expect(rows, index).toHaveLength(1);
    }
  });
});
