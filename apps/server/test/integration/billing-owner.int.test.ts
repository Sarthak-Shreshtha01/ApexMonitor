import { beforeAll, describe, expect, it } from 'vitest';
import { api, confirmEmail, pgQuery, redisClient, waitFor, registerTenant, Tenant } from './harness';

/**
 * Billing owner (KI-7): a project is billed to `projects.owner_user_id`. It can move to another
 * owner of the project, and the billing owner cannot be demoted or removed while it is theirs.
 */
describe('billing owner (real stack)', () => {
  let payer: Tenant; // created the project, so pays for it
  let partner: Tenant; // made an owner
  let dev: Tenant; // stays a developer
  const members = () => `/api/v1/projects/${payer.projectId}/members`;
  const billingOwner = () => `/api/v1/projects/${payer.projectId}/billing-owner`;
  const ownerOf = async () =>
    (await pgQuery<{ owner_user_id: string }>(`SELECT owner_user_id FROM projects WHERE id = $1`, [payer.projectId]))[0].owner_user_id;

  beforeAll(async () => {
    payer = await registerTenant('billing-payer');
    partner = await registerTenant('billing-partner');
    dev = await registerTenant('billing-dev');
    await confirmEmail(payer);
    expect((await api('POST', members(), { token: payer.accessToken, body: { email: partner.email, role: 'owner' } })).status).toBe(201);
    expect((await api('POST', members(), { token: payer.accessToken, body: { email: dev.email, role: 'developer' } })).status).toBe(201);
  });

  it('another owner cannot demote or remove the billing owner; the project would bill a non-owner', async () => {
    const demote = await api('PATCH', `${members()}/${payer.userId}`, { token: partner.accessToken, body: { role: 'developer' } });
    expect([demote.status, demote.body.error]).toEqual([409, 'BILLING_OWNER_MUST_CHANGE_FIRST']);
    const remove = await api('DELETE', `${members()}/${payer.userId}`, { token: partner.accessToken });
    expect([remove.status, remove.body.error]).toEqual([409, 'BILLING_OWNER_MUST_CHANGE_FIRST']);
    const [row] = await pgQuery(`SELECT role FROM project_members WHERE project_id = $1 AND user_id = $2`, [payer.projectId, payer.userId]);
    expect(row.role).toBe('owner');
    expect(await ownerOf()).toBe(payer.userId);
  });

  it('only an owner can be the billing owner; developers cannot move it', async () => {
    const toDev = await api('PUT', billingOwner(), { token: payer.accessToken, body: { userId: dev.userId } });
    expect([toDev.status, toDev.body.error]).toEqual([400, 'BILLING_OWNER_MUST_BE_OWNER']);
    const byDev = await api('PUT', billingOwner(), { token: dev.accessToken, body: { userId: dev.userId } });
    expect(byDev.status).toBe(403);
    const stranger = await registerTenant('billing-stranger');
    const toStranger = await api('PUT', billingOwner(), { token: payer.accessToken, body: { userId: stranger.userId } });
    expect(toStranger.status).toBe(400);
    expect(await ownerOf()).toBe(payer.userId);
  });

  it("an owner who doesn't pay can't push the bill onto someone else, only take it themselves", async () => {
    // partner tries to hand payer's bill to... payer is already it; make a third owner to try.
    const third = await registerTenant('billing-third');
    await api('POST', members(), { token: payer.accessToken, body: { email: third.email, role: 'owner' } });
    const push = await api('PUT', billingOwner(), { token: partner.accessToken, body: { userId: third.userId } });
    expect([push.status, push.body.error]).toEqual([403, 'NOT_BILLING_OWNER']);
    expect(await ownerOf()).toBe(payer.userId);
    await api('DELETE', `${members()}/${third.userId}`, { token: payer.accessToken });
  });

  it('moving the bill to another owner: the project lists the new owner, ingest uses their plan, and the old payer can step down', async () => {
    // The partner is on PRO; once they pay for the project, ingest allows their limit at once.
    await pgQuery(
      `INSERT INTO subscriptions (user_id, plan_tier, current_period_end) VALUES ($1, 'PRO', NOW() + interval '30 days')
       ON CONFLICT (user_id) DO UPDATE SET plan_tier = 'PRO', current_period_end = NOW() + interval '30 days'`,
      [partner.userId],
    );
    const before = (await api('GET', '/api/v1/projects', { token: payer.accessToken })).body.data.projects.find(
      (p: { id: string }) => p.id === payer.projectId,
    );
    expect(before.plan).toBe('free');

    // Ingest caches each project's payer for an hour; the move must drop that.
    const redis = await redisClient();
    await redis.set(`project_owner:${payer.projectId}`, payer.userId, 'EX', 3600);

    const moved = await api('PUT', billingOwner(), { token: payer.accessToken, body: { userId: partner.userId } });
    expect(moved.status).toBe(200);
    expect(moved.body.data.project).toMatchObject({ id: payer.projectId, ownerUserId: partner.userId, plan: 'pro' });
    expect(await ownerOf()).toBe(partner.userId);
    expect(await redis.get(`project_owner:${payer.projectId}`)).toBeNull();

    await waitFor(
      async () => {
        const [audit] = await pgQuery(
          `SELECT actor_user_id, metadata FROM audit_logs WHERE project_id = $1 AND action = 'project.billing_owner_changed' ORDER BY id DESC LIMIT 1`,
          [payer.projectId],
        );
        return audit?.actor_user_id === payer.userId && audit.metadata.from === payer.userId && audit.metadata.to === partner.userId;
      },
      { label: 'billing owner audit row' },
    );

    // Now the payer is just an owner and can be made a developer.
    const demote = await api('PATCH', `${members()}/${payer.userId}`, { token: partner.accessToken, body: { role: 'developer' } });
    expect(demote.status).toBe(200);
  });

  it('an owner can take the bill onto their own plan', async () => {
    await api('PATCH', `${members()}/${payer.userId}`, { token: partner.accessToken, body: { role: 'owner' } });
    const claimed = await api('PUT', billingOwner(), { token: payer.accessToken, body: { userId: payer.userId } });
    expect(claimed.status).toBe(200);
    expect(await ownerOf()).toBe(payer.userId);
    // Already theirs: nothing changes, still 200.
    expect((await api('PUT', billingOwner(), { token: payer.accessToken, body: { userId: payer.userId } })).status).toBe(200);
  });
});
