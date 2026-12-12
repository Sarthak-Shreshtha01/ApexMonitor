import { beforeAll, describe, expect, it } from 'vitest';
import {
  api,
  confirmEmail,
  createIngestKey,
  createRumKey,
  logEntry,
  pgQuery,
  redisClient,
  registerTenant,
  Tenant,
  waitFor,
} from './harness';

describe('API keys (real stack)', () => {
  let owner: Tenant;
  beforeAll(async () => {
    owner = await registerTenant('keys');
  });

  it('created keys are stored hashed with a prefix, listed, counted and usable', async () => {
    const { key, keyId } = await createIngestKey(owner, 'ci');
    const [row] = await pgQuery('SELECT key_prefix, key_hash, label, revoked_at FROM api_keys WHERE id = $1', [keyId]);
    expect(row).toMatchObject({ key_prefix: key.slice(0, 10), label: 'ci', revoked_at: null });
    expect(row.key_hash).toMatch(/^\$argon2id\$/);
    expect(row.key_hash).not.toContain(key);

    const list = await api('GET', `/api/v1/keys?projectId=${owner.projectId}`, { token: owner.accessToken });
    expect(list.body.data.keys.map((k: any) => k.id)).toContain(keyId);
    expect(JSON.stringify(list.body)).not.toContain(key);

    const stats = await api('GET', `/api/v1/keys/stats?projectId=${owner.projectId}`, { token: owner.accessToken });
    expect(stats.body.data.totalKeys).toBeGreaterThanOrEqual(1);

    expect((await api('POST', '/api/v1/ingest', { apiKey: key, body: { logs: [logEntry()] } })).status).toBe(202);
    // last_used_at is written fire-and-forget after the request is accepted.
    await waitFor(async () => (await pgQuery('SELECT last_used_at FROM api_keys WHERE id = $1', [keyId]))[0].last_used_at !== null, {
      label: 'last_used_at',
    });
  });

  it('a never-used key stops working immediately after revocation', async () => {
    const { key, keyId } = await createIngestKey(owner, 'revoke-me');
    const revoke = await api('DELETE', `/api/v1/keys/${keyId}?projectId=${owner.projectId}`, { token: owner.accessToken });
    expect(revoke.status).toBe(204);
    expect((await api('POST', '/api/v1/ingest', { apiKey: key, body: { logs: [logEntry()] } })).status).toBe(401);
    expect((await api('DELETE', `/api/v1/keys/${keyId}?projectId=${owner.projectId}`, { token: owner.accessToken })).status).toBe(404);
    const list = await api('GET', `/api/v1/keys?projectId=${owner.projectId}`, { token: owner.accessToken });
    expect(list.body.data.keys.map((k: any) => k.id)).not.toContain(keyId);
  });

  it('a key that was used recently stops working immediately after revocation (KI-5)', async () => {
    const { key, keyId } = await createIngestKey(owner, 'cached');
    expect((await api('POST', '/api/v1/ingest', { apiKey: key, body: { logs: [logEntry()] } })).status).toBe(202);
    const redis = await redisClient();
    expect(await redis.get(`api_key:ref:${keyId}`)).toMatch(/^[0-9a-f]{64}$/); // it really was cached
    await api('DELETE', `/api/v1/keys/${keyId}?projectId=${owner.projectId}`, { token: owner.accessToken });
    expect((await api('POST', '/api/v1/ingest', { apiKey: key, body: { logs: [logEntry()] } })).status).toBe(401);
  });

  it('Redis never holds a raw key, as a name or a value (KI-5)', async () => {
    const { key } = await createIngestKey(owner, 'no-raw-in-redis');
    expect((await api('POST', '/api/v1/ingest', { apiKey: key, body: { logs: [logEntry()] } })).status).toBe(202);
    const redis = await redisClient();
    const names = await redis.keys('*');
    expect(names.some((n) => n.includes(key))).toBe(false);
    const values = await Promise.all(names.filter((n) => n.startsWith('api_key:')).map((n) => redis.get(n)));
    expect(values.some((v) => v?.includes(key))).toBe(false);
  });

  it('the cache-write script refuses to cache a key with a revocation tombstone (real Redis Lua)', async () => {
    const { cacheValidatedKey, evictRevokedKey } = await import('@modules/auth/key-cache');
    const redis = await redisClient();
    expect(await cacheValidatedKey(redis, 'api', 'proj_lua_probe_key', 'lua-1', { projectId: owner.projectId })).toBe(true);
    await evictRevokedKey(redis, 'api', 'lua-1');
    expect(await cacheValidatedKey(redis, 'api', 'proj_lua_probe_key', 'lua-1', { projectId: owner.projectId })).toBe(false);
    expect(await redis.ttl('api_key:revoked:lua-1')).toBeGreaterThan(500);
  });

  it('keys that share a 10-char prefix all keep working (KI-26)', async () => {
    const a = await createIngestKey(owner, 'collide-a');
    const b = await createIngestKey(owner, 'collide-b');
    // Force the collision the old prefix lookup could not handle.
    await pgQuery('UPDATE api_keys SET key_prefix = $1 WHERE id = $2', [a.key.slice(0, 10), b.keyId]);
    for (const { key } of [a, b]) {
      expect((await api('POST', '/api/v1/ingest', { apiKey: key, body: { logs: [logEntry()] } })).status).toBe(202);
    }
    const rows = await pgQuery<{ key_lookup: string }>('SELECT key_lookup FROM api_keys WHERE id = ANY($1)', [[a.keyId, b.keyId]]);
    expect(rows.every((r) => /^[0-9a-f]{64}$/.test(r.key_lookup))).toBe(true);
  });

  it('a key created before the lookup column existed still works and gets its lookup filled in (KI-26)', async () => {
    const legacy = await createIngestKey(owner, 'legacy-no-lookup');
    const twin = await createIngestKey(owner, 'legacy-twin');
    // Simulate pre-migration rows that also collide on prefix.
    await pgQuery('UPDATE api_keys SET key_lookup = NULL, key_prefix = $1 WHERE id = ANY($2)', [
      twin.key.slice(0, 10),
      [legacy.keyId, twin.keyId],
    ]);
    expect((await api('POST', '/api/v1/ingest', { apiKey: twin.key, body: { logs: [logEntry()] } })).status).toBe(202);
    await waitFor(async () => (await pgQuery('SELECT key_lookup FROM api_keys WHERE id = $1', [twin.keyId]))[0].key_lookup !== null, {
      label: 'lookup backfill',
    });
    const [untouched] = await pgQuery('SELECT key_lookup FROM api_keys WHERE id = $1', [legacy.keyId]);
    expect(untouched.key_lookup).toBeNull(); // only the key that was actually presented is backfilled
  });

  it('RUM keys are listed without the secret and stop working as soon as they are revoked (KI-45)', async () => {
    const origin = 'https://shop.example';
    const rumKey = await createRumKey(owner, [origin]);
    const event = { type: 'page_view', path: '/', timestamp: new Date().toISOString() };
    expect((await api('POST', '/api/v1/rum', { rumKey, headers: { origin }, body: { events: [event] } })).status).toBe(202);

    const list = await api('GET', `/api/v1/keys/rum?projectId=${owner.projectId}`, { token: owner.accessToken });
    expect(list.status).toBe(200);
    const listed = list.body.data.keys.find((k: any) => rumKey.startsWith(k.keyPrefix));
    expect(listed).toMatchObject({ label: 'web', allowedOrigins: [origin] });
    expect(JSON.stringify(list.body)).not.toContain(rumKey);

    const revoked = await api('DELETE', `/api/v1/keys/rum/${listed.id}?projectId=${owner.projectId}`, { token: owner.accessToken });
    expect(revoked.status).toBe(204);
    expect((await api('POST', '/api/v1/rum', { rumKey, headers: { origin }, body: { events: [event] } })).status).toBe(401);
    const after = await api('GET', `/api/v1/keys/rum?projectId=${owner.projectId}`, { token: owner.accessToken });
    expect(after.body.data.keys.map((k: any) => k.id)).not.toContain(listed.id);
    expect((await api('DELETE', `/api/v1/keys/rum/${listed.id}?projectId=${owner.projectId}`, { token: owner.accessToken })).status).toBe(
      404,
    );
  });

  it('deprecated /auth/keys issues the same keys as /keys, in its old shape (ADR-0007)', async () => {
    const res = await api('POST', '/api/v1/auth/keys', { token: owner.accessToken, body: { projectId: owner.projectId, label: 'legacy' } });
    expect(res.status).toBe(201);
    expect(res.body.data.key).toMatch(/^pk_test_/);
    expect(res.headers.get('deprecation')).toMatch(/^@\d+$/);
    expect(res.headers.get('link')).toBe('</api/v1/keys>; rel="successor-version"');
    const listed = await api('GET', `/api/v1/keys?projectId=${owner.projectId}`, { token: owner.accessToken });
    expect(JSON.stringify(listed.body.data)).toContain('legacy');
    expect((await api('POST', '/api/v1/ingest', { apiKey: res.body.data.key, body: { logs: [logEntry()] } })).status).toBe(202);
  });
});

describe('project members and roles (real stack)', () => {
  let owner: Tenant;
  let dev: Tenant;
  const members = () => `/api/v1/projects/${owner.projectId}/members`;

  beforeAll(async () => {
    owner = await registerTenant('owner');
    await confirmEmail(owner); // adding members needs a confirmed account
    dev = await registerTenant('dev');
  });

  it('an account that has not confirmed its email cannot add members', async () => {
    const fresh = await registerTenant('unconfirmed-owner');
    const res = await api('POST', `/api/v1/projects/${fresh.projectId}/members`, {
      token: fresh.accessToken,
      body: { email: dev.email, role: 'developer' },
    });
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('EMAIL_NOT_VERIFIED');
  });

  it('owner adds an existing user as developer; unknown email → 404; missing fields → 400', async () => {
    expect(
      (await api('POST', members(), { token: owner.accessToken, body: { email: 'ghost@example.test', role: 'developer' } })).status,
    ).toBe(404);
    expect((await api('POST', members(), { token: owner.accessToken, body: { email: dev.email } })).status).toBe(400);
    const added = await api('POST', members(), { token: owner.accessToken, body: { email: dev.email, role: 'developer' } });
    expect(added.status).toBe(201);
    expect(added.body.data.member).toMatchObject({ userId: dev.userId, role: 'developer' });
  });

  it('developer can read project data but cannot manage keys or members', async () => {
    expect((await api('GET', `/api/v1/metrics/overview?projectId=${owner.projectId}`, { token: dev.accessToken })).status).toBe(200);
    expect((await api('GET', `/api/v1/logs?projectId=${owner.projectId}`, { token: dev.accessToken })).status).toBe(200);
    expect((await api('GET', members(), { token: dev.accessToken })).status).toBe(200);
    expect((await api('POST', '/api/v1/keys', { token: dev.accessToken, body: { projectId: owner.projectId, label: 'x' } })).status).toBe(
      403,
    );
    expect((await api('POST', '/api/v1/auth/rum-keys', { token: dev.accessToken, body: { projectId: owner.projectId } })).status).toBe(403);
    expect((await api('GET', `/api/v1/keys/rum?projectId=${owner.projectId}`, { token: dev.accessToken })).status).toBe(200);
    expect((await api('DELETE', `/api/v1/keys/rum/1?projectId=${owner.projectId}`, { token: dev.accessToken })).status).toBe(403);
    expect((await api('POST', members(), { token: dev.accessToken, body: { email: owner.email, role: 'developer' } })).status).toBe(403);
    expect((await api('PATCH', `${members()}/${dev.userId}`, { token: dev.accessToken, body: { role: 'owner' } })).status).toBe(403);
  });

  it('owners rename a project; developers and other tenants cannot; the change is audited', async () => {
    const project = `/api/v1/projects/${owner.projectId}`;
    expect((await api('PATCH', project, { token: dev.accessToken, body: { name: 'Hijacked' } })).status).toBe(403);
    const stranger = await registerTenant('stranger');
    expect((await api('PATCH', project, { token: stranger.accessToken, body: { name: 'Hijacked' } })).status).toBe(403);
    expect((await api('PATCH', project, { token: owner.accessToken, body: { name: ' x ' } })).status).toBe(400);

    const renamed = await api('PATCH', project, { token: owner.accessToken, body: { name: '  Checkout API  ' } });
    expect(renamed.status).toBe(200);
    expect(renamed.body.data.project).toMatchObject({ id: owner.projectId, name: 'Checkout API', role: 'owner' });
    // Members see the new name too.
    const devProjects = await api('GET', '/api/v1/projects', { token: dev.accessToken });
    expect(devProjects.body.data.projects.find((p: { id: string }) => p.id === owner.projectId).name).toBe('Checkout API');

    // The audit row is written after the response (fire-and-forget), so wait for it.
    const renameAudit = () =>
      pgQuery<{ metadata: any }>(`SELECT metadata FROM audit_logs WHERE project_id = $1 AND action = 'project.renamed'`, [owner.projectId]);
    await waitFor(async () => (await renameAudit()).length > 0, { label: 'rename audit row' });
    const [audit] = await renameAudit();
    expect(audit.metadata.to).toBe('Checkout API');
    expect(audit.metadata.from).toEqual(expect.any(String));
    expect(audit.metadata.from).not.toBe('Checkout API');
  });

  it('the project appears in the developer project list with role developer', async () => {
    const res = await api('GET', '/api/v1/projects', { token: dev.accessToken });
    expect(res.body.data.projects.find((p: any) => p.id === owner.projectId)).toMatchObject({ role: 'developer' });
  });

  it('owner promotes, then removes the member; access is revoked', async () => {
    const promoted = await api('PATCH', `${members()}/${dev.userId}`, { token: owner.accessToken, body: { role: 'owner' } });
    expect(promoted.body.data.member.role).toBe('owner');
    await api('PATCH', `${members()}/${dev.userId}`, { token: owner.accessToken, body: { role: 'developer' } });
    expect((await api('DELETE', `${members()}/${dev.userId}`, { token: owner.accessToken })).status).toBe(204);
    expect((await api('GET', `/api/v1/logs?projectId=${owner.projectId}`, { token: dev.accessToken })).status).toBe(403);
  });

  it('the last owner cannot be removed', async () => {
    expect((await api('DELETE', `${members()}/${owner.userId}`, { token: owner.accessToken })).status).toBe(400);
  });

  it('member changes are audited', async () => {
    // Audit rows are written fire-and-forget after each response.
    const expected = ['project.member_added', 'project.member_role_updated', 'project.member_removed'];
    await waitFor(
      async () => {
        const rows = await pgQuery<{ action: string }>('SELECT action FROM audit_logs WHERE project_id = $1', [owner.projectId]);
        return expected.every((a) => rows.some((r) => r.action === a));
      },
      { label: 'member audit rows' },
    );
  });

  it('roles are limited to owner/developer, in the API and in the database (KI-38)', async () => {
    // (an earlier test removed the developer; add them back)
    expect((await api('POST', members(), { token: owner.accessToken, body: { email: dev.email, role: 'viewer' } })).status).toBe(400);
    expect((await api('POST', members(), { token: owner.accessToken, body: { email: dev.email, role: 'developer' } })).status).toBe(201);
    const res = await api('PATCH', `${members()}/${dev.userId}`, { token: owner.accessToken, body: { role: 'superadmin' } });
    expect(res.status).toBe(400);
    const [row] = await pgQuery('SELECT role FROM project_members WHERE project_id = $1 AND user_id = $2', [owner.projectId, dev.userId]);
    expect(row.role).toBe('developer');
    await expect(
      pgQuery(`UPDATE project_members SET role = 'viewer' WHERE project_id = $1 AND user_id = $2`, [owner.projectId, dev.userId]),
    ).rejects.toThrow(/project_members_role_check/);
  });

  it('the last owner cannot demote themselves', async () => {
    const res = await api('PATCH', `${members()}/${owner.userId}`, { token: owner.accessToken, body: { role: 'developer' } });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('CANNOT_DEMOTE_LAST_OWNER');
    const [row] = await pgQuery('SELECT role FROM project_members WHERE project_id = $1 AND user_id = $2', [owner.projectId, owner.userId]);
    expect(row.role).toBe('owner');
  });

  it('creating a project makes the creator its owner', async () => {
    const created = await api('POST', '/api/v1/projects', { token: dev.accessToken, body: { name: 'Side project' } });
    expect(created.status).toBe(201);
    expect(created.body.data.project).toMatchObject({ name: 'Side project', role: 'owner' });
  });
});
