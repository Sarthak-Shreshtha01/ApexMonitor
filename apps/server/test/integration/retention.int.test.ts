import { beforeAll, describe, expect, it } from 'vitest';
import { config } from '@config';
import { LOG_RETENTION_DAYS, RUM_RAW_EVENT_RETENTION_DAYS } from '@shared/constants/retention';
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
