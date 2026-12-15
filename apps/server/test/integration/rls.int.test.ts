import crypto from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { api, confirmEmail, createIngestKey, createRumKey, logEntry, pgQuery, registerTenant, Tenant, waitFor } from './harness';

/**
 * Postgres row-level security (ADR-0002, migration 0013): even a query that forgets its
 * project filter, or names another tenant's project, sees and changes only the caller's rows.
 */
describe("row-level security: no tenant can reach another tenant's rows (real Postgres)", () => {
  let a: Tenant;
  let b: Tenant;
  let tenantTables: string[];

  const inScope = async <T>(
    t: Tenant | null,
    fn: (db: { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[]; rowCount: number | null }> }) => Promise<T>,
  ): Promise<T> => {
    const { runInTenantScope } = await import('@shared/tenancy/tenant-scope');
    const { getPg } = await import('@infrastructure/db/postgres');
    const scope = t ? { userId: t.userId, projectIds: [t.projectId] } : { userId: null, projectIds: [] };
    return runInTenantScope(scope, () => fn(getPg() as never));
  };

  /** Gives `t` at least one row in every tenant table, through the API where it can. */
  const seed = async (t: Tenant) => {
    const ingestKey = (await createIngestKey(t)).key;
    const rumKey = await createRumKey(t, ['https://shop.example']);
    const endpoint = `/rls/x${crypto.randomUUID().slice(0, 8)}`;
    expect(
      (await api('POST', '/api/v1/ingest', { apiKey: ingestKey, body: { logs: [logEntry({ endpoint, statusCode: 500 })] } })).status,
    ).toBe(202);
    const now = new Date().toISOString();
    expect(
      (
        await api('POST', '/api/v1/rum', {
          rumKey,
          headers: { origin: 'https://shop.example' },
          body: { events: [{ type: 'page_view', path: '/rls', timestamp: now }] },
        })
      ).status,
    ).toBe(202);
    const rule = await api('POST', '/api/v1/alerts/rules', {
      token: t.accessToken,
      body: { projectId: t.projectId, name: 'rls', conditionType: 'error_rate_high', threshold: 1 },
    });
    expect(rule.status).toBe(201);
    const slo = await api('POST', '/api/v1/slos', {
      token: t.accessToken,
      body: { projectId: t.projectId, name: 'rls', kind: 'availability', target: 99 },
    });
    expect(slo.status).toBe(201);
    await pgQuery(`INSERT INTO insights (project_id, endpoint, type, message) VALUES ($1, $2, 'latency_spike', 'rls test')`, [
      t.projectId,
      endpoint,
    ]);
    const [event] = await pgQuery<{ id: string }>(
      `INSERT INTO alert_events (alert_rule_id, project_id, kind, message) VALUES ($1, $2, 'triggered', 'rls test') RETURNING id`,
      [rule.body.data.rule.id, t.projectId],
    );
    await pgQuery(
      `INSERT INTO outbox (topic, project_id, payload, delivered_at) VALUES ('alert.realtime', $1, jsonb_build_object('eventId', $2::int), NOW())`,
      [t.projectId, Number(event.id)],
    );
    await pgQuery(
      `INSERT INTO remediation_runs (project_id, alert_rule_id, alert_event_id, rule_name, url, dry_run, status)
       VALUES ($1, $2, $3, 'rls', 'https://hooks.example.test/x', TRUE, 'dry_run')`,
      [t.projectId, rule.body.data.rule.id, Number(event.id)],
    );
    await confirmEmail(t);
    const invitation = await api('POST', `/api/v1/projects/${t.projectId}/invitations`, {
      token: t.accessToken,
      body: { email: `rls-${crypto.randomUUID()}@example.test`, role: 'developer' },
    });
    expect(invitation.status).toBe(201);
    await waitFor(async () => (await pgQuery('SELECT 1 FROM hourly_metrics WHERE project_id = $1', [t.projectId])).length > 0, {
      label: 'hourly_metrics',
    });
    await waitFor(async () => (await pgQuery('SELECT 1 FROM hourly_rum_metrics WHERE project_id = $1', [t.projectId])).length > 0, {
      label: 'hourly_rum_metrics',
    });
    await waitFor(async () => (await pgQuery('SELECT 1 FROM audit_logs WHERE project_id = $1', [t.projectId])).length > 0, {
      label: 'audit_logs',
    });
  };

  beforeAll(async () => {
    [a, b] = [await registerTenant('rls-a'), await registerTenant('rls-b')];
    await seed(a);
    await seed(b);
    tenantTables = (
      await pgQuery<{ table_name: string }>(
        `SELECT DISTINCT table_name FROM information_schema.columns
          WHERE table_schema = 'public' AND column_name = 'project_id' ORDER BY table_name`,
      )
    ).map((r) => r.table_name);
  });

  it('is active in this stack', async () => {
    const { isRowLevelSecurityActive } = await import('@shared/tenancy/tenant-scope');
    expect(isRowLevelSecurityActive()).toBe(true);
  });

  it('every table with a project_id column (and projects itself) has a policy, so new tables cannot be forgotten', async () => {
    expect(tenantTables.length).toBeGreaterThanOrEqual(10);
    // A table needs RLS and a policy; a view must run with the caller's rights (security_invoker).
    const rows = await pgQuery<{ relname: string; relkind: string; relrowsecurity: boolean; policies: number; invoker: boolean }>(
      `SELECT c.relname, c.relkind, c.relrowsecurity,
              (SELECT count(*)::int FROM pg_policies p WHERE p.tablename = c.relname) AS policies,
              COALESCE('security_invoker=true' = ANY (c.reloptions), FALSE) AS invoker
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relname = ANY ($1)`,
      [[...tenantTables, 'projects']],
    );
    const unprotected = rows.filter((r) => (r.relkind === 'v' ? !r.invoker : !r.relrowsecurity || r.policies === 0)).map((r) => r.relname);
    expect(unprotected).toEqual([]);
  });

  it("reads: tenant A sees only its own rows in every tenant table, even when asking for B's project", async () => {
    for (const table of tenantTables) {
      const everything = await inScope(a, (db) => db.query(`SELECT project_id FROM ${table}`));
      const foreign = everything.rows.filter((r) => r.project_id !== null && r.project_id !== a.projectId);
      expect(foreign, table).toEqual([]);
      const asked = await inScope(a, (db) => db.query(`SELECT 1 FROM ${table} WHERE project_id = $1`, [b.projectId]));
      expect(asked.rowCount, table).toBe(0);
      // A really has rows there (the test is not vacuous), and the system role still sees B's.
      if (table !== 'outbox' || everything.rows.length > 0) expect(everything.rows.length, `${table} (own rows)`).toBeGreaterThan(0);
      expect((await pgQuery(`SELECT 1 FROM ${table} WHERE project_id = $1`, [b.projectId])).length, `${table} (system)`).toBeGreaterThan(0);
    }
    const projects = await inScope(a, (db) => db.query('SELECT id FROM projects'));
    expect(projects.rows.map((r) => r.id)).toEqual([a.projectId]);
  });

  it("writes: tenant A cannot update, delete or insert B's rows", async () => {
    for (const table of tenantTables) {
      const updated = await inScope(a, (db) =>
        db.query(`UPDATE ${table} SET project_id = project_id WHERE project_id = $1`, [b.projectId]),
      );
      expect(updated.rowCount, `update ${table}`).toBe(0);
    }
    const deleted = await inScope(a, (db) => db.query('DELETE FROM api_keys WHERE project_id = $1', [b.projectId]));
    expect(deleted.rowCount).toBe(0);
    expect((await pgQuery('SELECT 1 FROM api_keys WHERE project_id = $1', [b.projectId])).length).toBeGreaterThan(0);

    await expect(
      inScope(a, (db) =>
        db.query(`INSERT INTO alert_rules (project_id, name, condition_type, threshold) VALUES ($1, 'planted', 'error_rate_high', 1)`, [
          b.projectId,
        ]),
      ),
    ).rejects.toThrow(/row-level security/);
    await expect(
      inScope(a, (db) =>
        db.query(`INSERT INTO project_members (project_id, user_id, role) VALUES ($1, $2, 'owner')`, [b.projectId, a.userId]),
      ),
    ).rejects.toThrow(/row-level security/);
    // Moving one of A's rows into B is refused too.
    await expect(
      inScope(a, (db) => db.query('UPDATE alert_rules SET project_id = $2 WHERE project_id = $1', [a.projectId, b.projectId])),
    ).rejects.toThrow(/row-level security/);
  });

  it('a repository call that forgets its access check still gets nothing of B', async () => {
    const { AlertsRepository } = await import('@modules/alerts/alerts.repository');
    const { KeysRepository } = await import('@modules/keys/keys.repository');
    const rules = await inScope(a, () => new AlertsRepository().listRules(b.projectId));
    expect(rules).toEqual([]);
    const keys = await inScope(a, () => new KeysRepository().listByProjectIds([b.projectId]));
    expect(keys).toEqual([]);
    expect((await new AlertsRepository().listRules(b.projectId)).length).toBeGreaterThan(0); // system: unaffected
  });

  it('explicit transactions on a checked-out client run in the scope too', async () => {
    const { runInTenantScope } = await import('@shared/tenancy/tenant-scope');
    const { getPg } = await import('@infrastructure/db/postgres');
    const seen = await runInTenantScope({ userId: a.userId, projectIds: [a.projectId] }, async () => {
      const client = await getPg().connect();
      try {
        await client.query('BEGIN');
        const inside = await client.query('SELECT DISTINCT project_id FROM api_keys');
        const role = await client.query('SELECT current_user AS role');
        await client.query('COMMIT');
        const after = await client.query('SELECT count(*)::int AS n FROM api_keys WHERE project_id = $1', [b.projectId]);
        return { inside: inside.rows.map((r) => r.project_id), role: role.rows[0].role, after: after.rows[0].n };
      } finally {
        client.release();
      }
    });
    expect(seen).toEqual({ inside: [a.projectId], role: 'apexmonitor_tenant', after: 0 });
    // The connection went back to the pool as the connecting role.
    expect((await pgQuery<{ role: string }>('SELECT current_user AS role'))[0].role).not.toBe('apexmonitor_tenant');
  });

  it('a scope with no projects sees no tenant rows at all', async () => {
    for (const table of tenantTables) {
      const res = await inScope(null, (db) => db.query(`SELECT 1 FROM ${table}`));
      expect(res.rowCount, table).toBe(0);
    }
  });

  it("through the API: a member of A gets 403 for B, and B's data is unchanged", async () => {
    const res = await api('GET', `/api/v1/alerts/rules?projectId=${b.projectId}`, { token: a.accessToken });
    expect(res.status).toBe(403);
    const own = await api('GET', `/api/v1/alerts/rules?projectId=${a.projectId}`, { token: a.accessToken });
    expect(own.status).toBe(200);
    expect(own.body.data.rules.length).toBeGreaterThan(0);
  });
});
