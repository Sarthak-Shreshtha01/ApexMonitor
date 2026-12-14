import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { NextFunction, Request, Response } from 'express';
import { appWith, FakePg, FakeRedis, PROJECT_A } from '../../helpers/fakes';

const redis = new FakeRedis();
const pg = new FakePg();
vi.mock('@infrastructure/redis', () => ({ getRedis: () => redis }));
vi.mock('@infrastructure/db/postgres', () => ({ getPg: () => pg }));

const { totpCode, totpStep } = await import('@shared/auth/totp');
const { sealSecret } = await import('@shared/auth/secret-box');
const { MfaService, MFA_CHALLENGE_ATTEMPTS, hashRecoveryCode } = await import('@modules/auth/mfa.service');
const { MfaController } = await import('@modules/auth/mfa.controller');
const { AuthController } = await import('@modules/auth/auth.controller');
const { AuthService } = await import('@modules/auth/auth.service');
const { SessionService } = await import('@modules/auth/session.service');
const { InvitationService, invitationMail, MAX_OPEN_INVITATIONS } = await import('@modules/invitations/invitation.service');
const { InvitationController } = await import('@modules/invitations/invitation.controller');
const { asyncHandler } = await import('@shared/middleware/async-handler');

const USER = 'usr_1';
const SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
const sqlOf = (re: RegExp) => pg.calls.filter((c) => re.test(c.sql));
const mfaUser = (o: Record<string, unknown> = {}) => ({
  id: USER,
  email: 'a@b.co',
  name: 'Ada',
  totp_secret_enc: sealSecret(SECRET, 'totp'),
  totp_enabled_at: new Date(),
  totp_last_step: null,
  ...o,
});
const FIND_USER = /SELECT id, email, name, totp_secret_enc/;

beforeEach(() => {
  pg.calls = [];
  (pg as unknown as { responses: unknown[] }).responses = [];
  redis.store.clear();
});

describe('MfaService', () => {
  const service = new MfaService();

  it('status reports whether it is on and how many recovery codes are left', async () => {
    pg.respond([{}], /totp_enabled_at IS NOT NULL/).respond([{ n: '7' }], /COUNT/);
    expect(await service.status(USER)).toEqual({ enabled: true, recoveryCodesLeft: 7 });
    expect(await service.status(USER)).toEqual({ enabled: false, recoveryCodesLeft: 0 });
  });

  it('setup stores a sealed secret for 15 minutes; refuses when already on or for an unknown user', async () => {
    pg.respond([mfaUser({ totp_enabled_at: null })], FIND_USER);
    const { secret, otpauthUri } = await service.beginSetup(USER);
    expect(otpauthUri).toContain(`secret=${secret}`);
    const stored = redis.store.get(`mfa:setup:${USER}`)!;
    expect(stored).not.toContain(secret);
    expect(redis.ttl.get(`mfa:setup:${USER}`)).toBe(900);

    pg.respond([mfaUser()], FIND_USER);
    await expect(service.beginSetup(USER)).rejects.toThrow('MFA_ALREADY_ENABLED');
    await expect(service.beginSetup(USER)).rejects.toThrow('USER_NOT_FOUND');
  });

  it('enable: needs the pending secret and a right code; then stores it with 10 hashed codes and a notice, in one transaction', async () => {
    pg.respond([mfaUser({ totp_enabled_at: null })], FIND_USER);
    await expect(service.enable(USER, '123456')).rejects.toThrow('MFA_SETUP_EXPIRED');

    redis.store.set(`mfa:setup:${USER}`, sealSecret(SECRET, 'totp'));
    pg.respond([mfaUser({ totp_enabled_at: null })], FIND_USER);
    const wrong = totpCode(SECRET, totpStep() + 5);
    await expect(service.enable(USER, wrong)).rejects.toThrow('INVALID_MFA_CODE');

    pg.respond([mfaUser({ totp_enabled_at: null })], FIND_USER);
    const { recoveryCodes } = await service.enable(USER, totpCode(SECRET, totpStep()));
    expect(recoveryCodes).toHaveLength(10);
    const insert = sqlOf(/INSERT INTO mfa_recovery_codes/)[0];
    expect(insert.params[1]).toEqual(recoveryCodes.map(hashRecoveryCode));
    expect(sqlOf(/BEGIN|COMMIT/).map((c) => c.sql)).toEqual(['BEGIN', 'COMMIT']);
    const mail = JSON.parse(sqlOf(/INSERT INTO outbox/)[0].params[0] as string);
    expect(mail).toMatchObject({ to: 'a@b.co', subject: 'Two-factor sign-in is on for your ApexMonitor account' });
    expect(redis.store.has(`mfa:setup:${USER}`)).toBe(false);

    pg.respond([mfaUser()], FIND_USER);
    await expect(service.enable(USER, '123456')).rejects.toThrow('MFA_ALREADY_ENABLED');
    await expect(service.enable(USER, '123456')).rejects.toThrow('USER_NOT_FOUND');
  });

  it('a transaction that fails rolls back', async () => {
    redis.store.set(`mfa:setup:${USER}`, sealSecret(SECRET, 'totp'));
    pg.respond([mfaUser({ totp_enabled_at: null })], FIND_USER);
    const original = pg.query.getMockImplementation()!;
    pg.query.mockImplementation(async (sql: string, params?: unknown[]) => {
      if (/INSERT INTO outbox/.test(sql)) throw new Error('boom');
      return original(sql, params);
    });
    await expect(service.enable(USER, totpCode(SECRET, totpStep()))).rejects.toThrow('boom');
    pg.query.mockImplementation(original);
    expect(sqlOf(/ROLLBACK/)).toHaveLength(1);
  });

  it('disable and new recovery codes need a code: an app code not used before, or an unused recovery code', async () => {
    pg.respond([mfaUser({ totp_enabled_at: null })], FIND_USER);
    await expect(service.disable(USER, '123456')).rejects.toThrow('MFA_NOT_ENABLED');
    pg.respond([mfaUser({ totp_enabled_at: null })], FIND_USER);
    await expect(service.regenerateRecoveryCodes(USER, '123456')).rejects.toThrow('MFA_NOT_ENABLED');

    // App code whose step was already used: claimStep updates nothing.
    pg.respond([mfaUser()], FIND_USER);
    await expect(service.disable(USER, totpCode(SECRET, totpStep()))).rejects.toThrow('INVALID_MFA_CODE');

    pg.respond([mfaUser()], FIND_USER).respond([{}], /SET totp_last_step = \$2/);
    await service.disable(USER, totpCode(SECRET, totpStep()));
    expect(sqlOf(/DELETE FROM mfa_recovery_codes/)).toHaveLength(1);
    expect(JSON.parse(sqlOf(/INSERT INTO outbox/)[0].params[0] as string).subject).toMatch(/turned off/);

    pg.respond([mfaUser()], FIND_USER).respond([{}], /UPDATE mfa_recovery_codes/);
    const { recoveryCodes } = await service.regenerateRecoveryCodes(USER, 'abcde-fghjk');
    expect(recoveryCodes).toHaveLength(10);
    expect(sqlOf(/UPDATE mfa_recovery_codes/)[0].params).toEqual([USER, hashRecoveryCode('abcdefghjk')]);

    pg.respond([mfaUser({ totp_secret_enc: null })], FIND_USER);
    await expect(service.regenerateRecoveryCodes(USER, '123456')).rejects.toThrow('INVALID_MFA_CODE');
  });

  it('a challenge completes once with a right code; wrong codes use up its attempts', async () => {
    const { mfaToken } = await service.challenge(USER);
    expect([...redis.store.keys()].some((k) => k.includes(mfaToken))).toBe(false); // stored hashed

    pg.respond([mfaUser()], FIND_USER).respond([{}], /SET totp_last_step = \$2/);
    expect(await service.completeChallenge(mfaToken, totpCode(SECRET, totpStep()))).toBe(USER);
    await expect(service.completeChallenge(mfaToken, '000000')).rejects.toThrow('INVALID_MFA_TOKEN');

    const second = await service.challenge(USER);
    for (let i = 1; i <= MFA_CHALLENGE_ATTEMPTS; i++) {
      pg.respond([mfaUser()], FIND_USER);
      await expect(service.completeChallenge(second.mfaToken, '000000')).rejects.toThrow('INVALID_MFA_CODE');
    }
    await expect(service.completeChallenge(second.mfaToken, '000000')).rejects.toThrow('INVALID_MFA_TOKEN');

    // Two-factor turned off in between: the challenge can't be completed.
    const third = await service.challenge(USER);
    pg.respond([mfaUser({ totp_enabled_at: null })], FIND_USER);
    await expect(service.completeChallenge(third.mfaToken, 'abcde-fghjk')).rejects.toThrow('INVALID_MFA_CODE');
  });

  it('only one of two racing requests completes a challenge', async () => {
    const { mfaToken } = await service.challenge(USER);
    pg.respond([mfaUser()], FIND_USER).respond([{}], /UPDATE mfa_recovery_codes/);
    redis.del.mockResolvedValueOnce(0);
    await expect(service.completeChallenge(mfaToken, 'abcde-fghjk')).rejects.toThrow('INVALID_MFA_TOKEN');
  });
});

/** Mounts handlers with a signed-in user (and project) already set, as the route guards would. */
const appFor = (mount: (app: import('express').Express) => void) =>
  appWith((app) => {
    app.use((req: Request, _res: Response, next: NextFunction) => {
      req.user = { id: USER, email: 'a@b.co' } as never;
      req.project = { id: PROJECT_A, role: 'owner' } as never;
      next();
    });
    mount(app);
  });

describe('MFA and login HTTP handlers', () => {
  afterEach(() => vi.restoreAllMocks());

  it('settings routes map service results and errors', async () => {
    const c = new MfaController();
    const app = await appFor((a) => {
      a.get('/s', asyncHandler(c.status));
      a.post('/setup', asyncHandler(c.setup));
      a.post('/enable', asyncHandler(c.enable));
      a.post('/disable', asyncHandler(c.disable));
      a.post('/codes', asyncHandler(c.recoveryCodes));
    });
    vi.spyOn(MfaService.prototype, 'status').mockResolvedValue({ enabled: false, recoveryCodesLeft: 0 });
    vi.spyOn(MfaService.prototype, 'beginSetup').mockResolvedValue({ secret: 'S', otpauthUri: 'otpauth://x' });
    vi.spyOn(MfaService.prototype, 'enable')
      .mockRejectedValueOnce(new Error('INVALID_MFA_CODE'))
      .mockResolvedValue({ recoveryCodes: ['a'] });
    vi.spyOn(MfaService.prototype, 'disable').mockRejectedValueOnce(new Error('MFA_NOT_ENABLED')).mockResolvedValue();
    vi.spyOn(MfaService.prototype, 'regenerateRecoveryCodes').mockResolvedValue({ recoveryCodes: ['b'] });

    expect((await request(app).get('/s')).body.data).toEqual({ enabled: false, recoveryCodesLeft: 0 });
    expect((await request(app).post('/setup')).body.data.secret).toBe('S');
    expect((await request(app).post('/enable').send({ code: '1' })).status).toBe(400); // too short
    const wrong = await request(app).post('/enable').send({ code: '123456' });
    expect([wrong.status, wrong.body.error]).toEqual([400, 'INVALID_MFA_CODE']);
    expect((await request(app).post('/enable').send({ code: '123456' })).body.data).toEqual({ recoveryCodes: ['a'] });
    expect((await request(app).post('/disable').send({ code: '123456' })).status).toBe(409);
    expect((await request(app).post('/disable').send({ code: '123456' })).body.data).toEqual({ enabled: false });
    expect((await request(app).post('/codes').send({ code: '123456' })).body.data).toEqual({ recoveryCodes: ['b'] });
  });

  it('login: a challenge sets no cookie; the second step starts the session or explains the error', async () => {
    const c = new AuthController();
    const app = await appWith((a) => {
      a.post('/login', c.login);
      a.post('/login/2fa', c.loginMfa);
      a.post('/oauth/exchange', c.oauthExchange);
    });
    vi.spyOn(AuthService.prototype, 'login').mockResolvedValue({ mfaRequired: true, mfaToken: 't'.repeat(43) });
    const first = await request(app).post('/login').send({ email: 'a@b.co', password: 'correct-horse-battery' });
    expect(first.body.data).toEqual({ mfaRequired: true, mfaToken: 't'.repeat(43) });
    expect(first.headers['set-cookie']).toBeUndefined();

    vi.spyOn(AuthService.prototype, 'exchangeOAuthLoginCode').mockResolvedValue({ mfaRequired: true, mfaToken: 'o'.repeat(43) });
    const oauth = await request(app)
      .post('/oauth/exchange')
      .send({ code: 'c'.repeat(43) });
    expect(oauth.body.data).toEqual({ mfaRequired: true, mfaToken: 'o'.repeat(43) });
    expect(oauth.headers['set-cookie']).toBeUndefined();

    const complete = vi.spyOn(AuthService.prototype, 'completeMfaLogin');
    complete.mockRejectedValueOnce(new Error('INVALID_MFA_TOKEN')).mockRejectedValueOnce(new Error('INVALID_MFA_CODE'));
    complete.mockRejectedValueOnce(new Error('boom'));
    complete.mockResolvedValueOnce({
      user: { id: USER, email: 'a@b.co', name: 'Ada' },
      accessToken: 'unused',
      token: 'unused',
    });
    // The session is recorded only after the second factor; its tokens are what the client gets.
    const open = vi
      .spyOn(SessionService.prototype, 'open')
      .mockResolvedValue({ sessionId: 'ses_1', accessToken: 'acc', refreshToken: 'ref' });
    const body = { mfaToken: 't'.repeat(43), code: '123456' };
    expect((await request(app).post('/login/2fa').send(body)).body.error).toBe('MFA_EXPIRED');
    expect((await request(app).post('/login/2fa').send(body)).body.error).toBe('INVALID_MFA_CODE');
    expect((await request(app).post('/login/2fa').send(body)).status).toBe(500);
    const ok = await request(app).post('/login/2fa').send(body);
    expect(ok.status).toBe(200);
    expect(ok.body.data).toEqual({ user: { id: USER, email: 'a@b.co', name: 'Ada' }, accessToken: 'acc' });
    expect(ok.headers['set-cookie'][0]).toContain('refresh_token=ref');
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith({ id: USER, email: 'a@b.co', name: 'Ada' }, undefined);
    expect((await request(app).post('/login/2fa').send({ code: '1' })).status).toBe(400);
  });

  it('AuthService.login returns a challenge instead of tokens when two-factor is on', async () => {
    const service = new AuthService();
    const { UserService } = await import('@modules/users/user.service');
    vi.spyOn(UserService.prototype, 'login').mockResolvedValue({
      user: { id: USER, email: 'a@b.co', name: 'Ada' },
      accessToken: 'a',
      refreshToken: 'r',
      token: 'a',
    });
    vi.spyOn(MfaService.prototype, 'isEnabled').mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    expect(await service.login('a@b.co', 'pw')).toMatchObject({ accessToken: 'a' });
    expect(await service.login('a@b.co', 'pw')).toEqual({ mfaRequired: true, mfaToken: expect.any(String) });

    vi.spyOn(MfaService.prototype, 'completeChallenge').mockResolvedValue(USER);
    const issue = vi
      .spyOn(UserService.prototype, 'issueSession')
      .mockResolvedValue({ user: { id: USER, email: 'a@b.co', name: 'Ada' }, accessToken: 'x', refreshToken: 'y', token: 'x' });
    expect((await service.completeMfaLogin('t', '123456')).accessToken).toBe('x');
    expect(issue).toHaveBeenCalledWith(USER);
  });
});

describe('InvitationService', () => {
  const service = new InvitationService();
  const row = {
    id: '7',
    project_id: PROJECT_A,
    email: 'b@c.co',
    role: 'developer',
    invited_by_name: 'Ada',
    expires_at: new Date('2027-01-01'),
    created_at: new Date('2026-12-01'),
  };

  it('the email names the inviter, project and role, and links to /invite', () => {
    const mail = invitationMail({
      to: 'b@c.co',
      inviter: 'Ada',
      projectName: 'Shop',
      role: 'owner',
      token: 'TOK',
      frontendUrl: 'https://app.x/',
    });
    expect(mail.subject).toBe('Ada invited you to Shop on ApexMonitor');
    expect(mail.text).toContain('as an owner');
    expect(mail.text).toContain('https://app.x/invite?token=TOK');
    expect(invitationMail({ to: 'b', inviter: null, projectName: 'S', role: 'developer', token: 't' }).subject).toBe(
      'A teammate invited you to S on ApexMonitor',
    );
  });

  it('invite: refuses members and floods, replaces a pending invitation, and queues the email with the insert', async () => {
    pg.respond([{}], /FROM project_members/);
    await expect(service.invite(PROJECT_A, USER, 'b@c.co', 'developer')).rejects.toThrow('ALREADY_MEMBER');
    pg.respond([{ n: String(MAX_OPEN_INVITATIONS) }], /COUNT/);
    await expect(service.invite(PROJECT_A, USER, 'b@c.co', 'developer')).rejects.toThrow('TOO_MANY_INVITATIONS');
    pg.respond([{ n: '0' }], /COUNT/);
    await expect(service.invite(PROJECT_A, USER, 'b@c.co', 'developer')).rejects.toThrow('PROJECT_NOT_FOUND');

    pg.calls = [];
    pg.respond([{ n: '0' }], /COUNT/)
      .respond([{ project_name: 'Shop', inviter_name: 'Ada' }], /AS project_name/)
      .respond([row], /INSERT INTO project_invitations/);
    const inv = await service.invite(PROJECT_A, USER, 'b@c.co', 'developer');
    expect(inv).toEqual({
      id: 7,
      email: 'b@c.co',
      role: 'developer',
      invitedBy: 'Ada',
      expiresAt: '2027-01-01T00:00:00.000Z',
      createdAt: '2026-12-01T00:00:00.000Z',
    });
    expect(sqlOf(/SET revoked_at = NOW\(\)/)).toHaveLength(1);
    const mail = JSON.parse(sqlOf(/INSERT INTO outbox/)[0].params[1] as string);
    const token = /token=([\w-]+)/.exec(mail.text)![1];
    expect(sqlOf(/INSERT INTO project_invitations/)[0].params[3]).not.toBe(token);
  });

  it('list, revoke, peek and accept', async () => {
    pg.respond([row], /FROM project_invitations i LEFT JOIN/);
    expect(await service.list(PROJECT_A)).toHaveLength(1);
    await expect(service.revoke(PROJECT_A, 7)).rejects.toThrow('INVITATION_NOT_FOUND');
    pg.respond([{}], /SET revoked_at/);
    await service.revoke(PROJECT_A, 7);

    await expect(service.peek('t'.repeat(43))).rejects.toThrow('INVALID_INVITATION');
    pg.respond([{ ...row, project_name: 'Shop' }], /JOIN projects/);
    expect(await service.peek('t'.repeat(43))).toMatchObject({ projectName: 'Shop', role: 'developer', invitedBy: 'Ada' });

    await expect(service.accept('t'.repeat(43), USER)).rejects.toThrow('INVALID_INVITATION');
    pg.respond([{ ...row, project_name: 'Shop' }], /FOR UPDATE/);
    await expect(service.accept('t'.repeat(43), USER)).rejects.toThrow('INVITATION_EMAIL_MISMATCH');
    pg.respond([{ ...row, project_name: 'Shop' }], /FOR UPDATE/).respond([{}], /lower\(email\) = lower\(\$2\)/);
    expect(await service.accept('t'.repeat(43), USER)).toEqual({ projectId: PROJECT_A, projectName: 'Shop', role: 'developer' });
    expect(sqlOf(/ON CONFLICT \(project_id, user_id\) DO NOTHING/)).toHaveLength(1);
    expect(sqlOf(/email_verified_at = COALESCE/)).toHaveLength(1);
  });

  it('HTTP handlers', async () => {
    const c = new InvitationController();
    const app = await appFor((a) => {
      a.post('/p/:projectId/inv', asyncHandler(c.create));
      a.get('/p/:projectId/inv', asyncHandler(c.list));
      a.delete('/p/:projectId/inv/:invitationId', asyncHandler(c.revoke));
      a.post('/check', asyncHandler(c.check));
      a.post('/accept', asyncHandler(c.accept));
    });
    const inv = { id: 7, email: 'b@c.co', role: 'developer' as const, invitedBy: 'Ada', expiresAt: 'x', createdAt: 'y' };
    vi.spyOn(InvitationService.prototype, 'invite').mockRejectedValueOnce(new Error('ALREADY_MEMBER')).mockResolvedValue(inv);
    vi.spyOn(InvitationService.prototype, 'list').mockResolvedValue([inv]);
    vi.spyOn(InvitationService.prototype, 'revoke').mockResolvedValue();
    vi.spyOn(InvitationService.prototype, 'peek')
      .mockRejectedValueOnce(new Error('INVALID_INVITATION'))
      .mockResolvedValue({ projectName: 'Shop', email: 'b@c.co', role: 'developer', invitedBy: 'Ada', expiresAt: 'x' });
    vi.spyOn(InvitationService.prototype, 'accept')
      .mockRejectedValueOnce(new Error('INVITATION_EMAIL_MISMATCH'))
      .mockResolvedValue({ projectId: PROJECT_A, projectName: 'Shop', role: 'developer' });

    expect((await request(app).post(`/p/${PROJECT_A}/inv`).send({ email: 'nope', role: 'developer' })).status).toBe(400);
    expect((await request(app).post(`/p/${PROJECT_A}/inv`).send({ email: 'b@c.co', role: 'developer' })).status).toBe(409);
    expect((await request(app).post(`/p/${PROJECT_A}/inv`).send({ email: 'b@c.co', role: 'developer' })).body.data.invitation).toEqual(inv);
    expect((await request(app).get(`/p/${PROJECT_A}/inv`)).body.data.invitations).toEqual([inv]);
    expect((await request(app).delete(`/p/${PROJECT_A}/inv/7`)).status).toBe(204);
    expect((await request(app).delete(`/p/${PROJECT_A}/inv/abc`)).status).toBe(400);
    const tok = { token: 't'.repeat(43) };
    expect((await request(app).post('/check').send(tok)).body.error).toBe('INVALID_TOKEN');
    expect((await request(app).post('/check').send(tok)).body.data.invitation.projectName).toBe('Shop');
    expect((await request(app).post('/accept').send(tok)).status).toBe(403);
    expect((await request(app).post('/accept').send(tok)).body.data.projectId).toBe(PROJECT_A);
  });
});
