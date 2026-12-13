import crypto from 'crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { api, confirmEmail, pgQuery, registerTenant, Tenant } from './harness';

async function lastInvite(to: string): Promise<{ subject: string; text: string; token: string }> {
  const [row] = await pgQuery<{ payload: { subject: string; text: string } }>(
    `SELECT payload FROM outbox WHERE topic = 'email.send' AND payload->>'to' = $1 ORDER BY id DESC LIMIT 1`,
    [to],
  );
  if (!row) throw new Error(`no email queued for ${to}`);
  return { ...row.payload, token: /invite\?token=([A-Za-z0-9_-]+)/.exec(row.payload.text)?.[1] ?? '' };
}

const invite = (owner: Tenant, email: string, role = 'developer') =>
  api('POST', `/api/v1/projects/${owner.projectId}/invitations`, { token: owner.accessToken, body: { email, role } });
const accept = (who: Tenant, token: string) => api('POST', '/api/v1/invitations/accept', { token: who.accessToken, body: { token } });

describe('project invitations by email (real stack, P4a)', () => {
  let owner: Tenant;
  let invitee: Tenant;
  let stranger: Tenant;

  beforeAll(async () => {
    owner = await registerTenant('inv-owner');
    invitee = await registerTenant('inv-guest');
    stranger = await registerTenant('inv-stranger');
  });

  it('an unconfirmed owner cannot invite (it would contact someone)', async () => {
    const res = await invite(owner, invitee.email);
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('EMAIL_NOT_VERIFIED');
  });

  it('a confirmed owner invites; the email carries a single-use link and only its hash is stored', async () => {
    await confirmEmail(owner);
    const res = await invite(owner, invitee.email.toUpperCase());
    expect(res.status).toBe(201);
    expect(res.body.data.invitation).toMatchObject({ email: invitee.email.toUpperCase(), role: 'developer', invitedBy: 'Test inv-owner' });
    const mail = await lastInvite(invitee.email.toUpperCase());
    expect(mail.subject).toMatch(/^Test inv-owner invited you to .+ on ApexMonitor$/);
    expect(mail.text).toContain('http://localhost:3001/invite?token=');
    const [row] = await pgQuery(`SELECT token_hash FROM project_invitations WHERE id = $1`, [res.body.data.invitation.id]);
    expect(row.token_hash).toBe(crypto.createHash('sha256').update(mail.token).digest('hex'));

    const list = await api('GET', `/api/v1/projects/${owner.projectId}/invitations`, { token: owner.accessToken });
    expect(list.body.data.invitations).toHaveLength(1);
  });

  it('anyone with the link can see what it is for; a made-up token is 400', async () => {
    const { token } = await lastInvite(invitee.email.toUpperCase());
    const res = await api('POST', '/api/v1/invitations/check', { body: { token } });
    expect(res.status).toBe(200);
    expect(res.body.data.invitation).toMatchObject({ role: 'developer', invitedBy: 'Test inv-owner', email: invitee.email.toUpperCase() });
    expect((await api('POST', '/api/v1/invitations/check', { body: { token: 'x'.repeat(43) } })).status).toBe(400);
  });

  it('someone signed in with another address cannot accept it', async () => {
    const { token } = await lastInvite(invitee.email.toUpperCase());
    const res = await accept(stranger, token);
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('INVITATION_EMAIL_MISMATCH');
    expect((await api('GET', `/api/v1/projects/${owner.projectId}/members`, { token: stranger.accessToken })).status).toBe(403);
  });

  it('the invitee accepts once: becomes a member with the role, and the address counts as confirmed', async () => {
    const { token } = await lastInvite(invitee.email.toUpperCase());
    const res = await accept(invitee, token);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ projectId: owner.projectId, role: 'developer' });
    const projects = await api('GET', '/api/v1/projects', { token: invitee.accessToken });
    expect(projects.body.data.projects.map((p: { id: string }) => p.id)).toContain(owner.projectId);
    const me = await api('GET', '/api/v1/users/me', { token: invitee.accessToken });
    expect(me.body.data.profile.emailVerifiedAt).toEqual(expect.any(String));
    expect((await accept(invitee, token)).status).toBe(400);
    const list = await api('GET', `/api/v1/projects/${owner.projectId}/invitations`, { token: owner.accessToken });
    expect(list.body.data.invitations).toHaveLength(0);
  });

  it('members cannot be invited again, and developers cannot invite or list invitations', async () => {
    expect((await invite(owner, invitee.email)).body.error).toBe('CONFLICT');
    await confirmEmail(invitee);
    const asDeveloper = await api('POST', `/api/v1/projects/${owner.projectId}/invitations`, {
      token: invitee.accessToken,
      body: { email: 'x@example.test', role: 'developer' },
    });
    expect(asDeveloper.status).toBe(403);
    expect((await api('GET', `/api/v1/projects/${owner.projectId}/invitations`, { token: invitee.accessToken })).status).toBe(403);
  });

  it('re-inviting replaces the old link; revoking kills the link', async () => {
    const email = `later-${crypto.randomUUID()}@example.test`;
    await invite(owner, email);
    const first = await lastInvite(email);
    const second = await invite(owner, email, 'owner');
    const newer = await lastInvite(email);
    expect((await api('POST', '/api/v1/invitations/check', { body: { token: first.token } })).status).toBe(400);
    expect((await api('POST', '/api/v1/invitations/check', { body: { token: newer.token } })).body.data.invitation.role).toBe('owner');

    const id = second.body.data.invitation.id;
    expect((await api('DELETE', `/api/v1/projects/${owner.projectId}/invitations/${id}`, { token: owner.accessToken })).status).toBe(204);
    expect((await api('DELETE', `/api/v1/projects/${owner.projectId}/invitations/${id}`, { token: owner.accessToken })).status).toBe(404);
    expect((await api('POST', '/api/v1/invitations/check', { body: { token: newer.token } })).status).toBe(400);
  });

  it('an expired invitation cannot be accepted, and accepting never demotes an existing owner', async () => {
    const late = await registerTenant('inv-late');
    await invite(owner, late.email);
    const { token } = await lastInvite(late.email);
    await pgQuery(`UPDATE project_invitations SET expires_at = NOW() - INTERVAL '1 minute' WHERE lower(email) = lower($1)`, [late.email]);
    expect((await accept(late, token)).status).toBe(400);

    // An owner invited (as developer) to their own project stays owner.
    await pgQuery(
      `INSERT INTO project_invitations (project_id, email, role, token_hash, expires_at) VALUES ($1, $2, 'developer', $3, NOW() + INTERVAL '1 day')`,
      [owner.projectId, owner.email, crypto.createHash('sha256').update('self-invite-token-0000').digest('hex')],
    );
    expect((await accept(owner, 'self-invite-token-0000')).status).toBe(200);
    const [m] = await pgQuery(`SELECT role FROM project_members WHERE project_id = $1 AND user_id = $2`, [owner.projectId, owner.userId]);
    expect(m.role).toBe('owner');
  });
});
