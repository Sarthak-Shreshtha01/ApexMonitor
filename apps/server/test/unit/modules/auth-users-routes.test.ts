import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { appWith, PROJECT_A } from '../../helpers/fakes';

vi.mock('@infrastructure/db/postgres', () => ({ getPg: () => ({ query: vi.fn(async () => ({ rows: [] })) }) }));
vi.mock('@infrastructure/redis', () => ({ getRedis: () => ({}) }));
const emailCheck = { verified: true };
vi.mock('@shared/auth/email-verified', () => ({
  requireVerifiedEmail: (_req: unknown, _res: unknown, next: (e?: unknown) => void) =>
    next(emailCheck.verified ? undefined : new Error('EMAIL_NOT_VERIFIED')),
  assertEmailVerified: async () => {
    if (!emailCheck.verified) throw new Error('EMAIL_NOT_VERIFIED');
  },
}));
const recordSafe = vi.fn(async () => undefined);
vi.mock('@shared/services/audit-log.service', () => ({ auditLogService: { recordSafe } }));

const tokens = { accessToken: 'acc', refreshToken: 'ref', token: 'acc', user: { id: 'usr_1', email: 'u@x.test', name: 'U' } };
const userSvc = {
  register: vi.fn(),
  login: vi.fn(),
  refreshSession: vi.fn(),
  getProfile: vi.fn(),
  updateProfile: vi.fn(),
  listProjects: vi.fn(async () => [{ id: PROJECT_A, role: 'owner' }]),
  listProjectMembers: vi.fn(),
  addProjectMember: vi.fn(),
  updateMemberRole: vi.fn(),
  removeMember: vi.fn(),
};
vi.mock('@modules/users/user.service', () => ({
  UserService: class {
    constructor() {
      return userSvc;
    }
  },
}));
const authSvc = {
  login: vi.fn(),
  refreshSession: vi.fn(),
  buildOAuthAuthorizationUrl: vi.fn(),
  handleOAuthCallback: vi.fn(),
  getFrontendUrl: () => 'http://web',
  createOAuthLoginCode: vi.fn(async () => 'C'.repeat(43)),
  exchangeOAuthLoginCode: vi.fn(),
  oauthProviders: vi.fn(() => ['github']),
};
vi.mock('@modules/auth/auth.service', () => ({
  AuthService: class {
    constructor() {
      return authSvc;
    }
  },
}));
const keysSvc = {
  create: vi.fn(async (_userId: string, input: { projectId: string; label: string }) => ({
    keyId: 7,
    keyPrefix: 'pk_test_ab',
    plaintextKey: 'pk_test_newkey',
    ...input,
  })),
  createRum: vi.fn(async (_userId: string, input: { projectId: string; label?: string; allowedOrigins: string[] }) => ({
    keyId: 8,
    keyPrefix: 'rum_abcdef',
    key: 'rum_newkey',
    label: input.label ?? null,
    allowedOrigins: input.allowedOrigins,
    projectId: input.projectId,
  })),
};
vi.mock('@modules/keys/keys.service', () => ({
  KeysService: class {
    constructor() {
      return keysSvc;
    }
  },
}));

const sessionSvc = {
  open: vi.fn(async () => ({ sessionId: 'ses_1', accessToken: 'acc', refreshToken: 'ref' })),
  refresh: vi.fn(),
  endByRefreshToken: vi.fn(async () => undefined),
  list: vi.fn(async () => []),
  revoke: vi.fn(async () => undefined),
  revokeOthers: vi.fn(async () => 0),
};
vi.mock('@modules/auth/session.service', () => ({
  SessionService: class {
    static isRevoked = vi.fn(async () => false);
    constructor() {
      return sessionSvc;
    }
  },
}));

const { authRouter } = await import('@modules/auth/auth.router');
const { userRouter } = await import('@modules/users/user.router');
const { projectsRouter } = await import('@modules/projects/projects.router');
const { keysRouter } = await import('@modules/keys/keys.router');
const { signAccessToken } = await import('@shared/auth/tokens');

const app = appWith((a) => {
  a.use('/auth', authRouter);
  a.use('/users', userRouter);
  a.use('/projects', projectsRouter);
  a.use('/keys', keysRouter);
});
const bearer = { authorization: `Bearer ${signAccessToken({ id: 'usr_1', email: 'u@x.test' })}` };

beforeEach(() => {
  Object.values(userSvc).forEach((f) => f.mockClear());
  Object.values(authSvc).forEach((f) => typeof f === 'function' && 'mockClear' in f && f.mockClear());
  Object.values(keysSvc).forEach((f) => f.mockClear());
});

describe('auth routes', () => {
  it('session routes: list, end one, end all others; ids are validated; logout ends the session', async () => {
    const SID = 'ses_' + 'a'.repeat(32);
    const withSession = { authorization: `Bearer ${signAccessToken({ id: 'usr_1', email: 'u@x.test', sessionId: SID })}` };
    sessionSvc.list.mockResolvedValueOnce([{ id: SID, device: 'Chrome on macOS', current: true }] as never);
    const list = await request(await app)
      .get('/auth/sessions')
      .set(withSession);
    expect(list.body.data.sessions[0].current).toBe(true);
    expect(sessionSvc.list).toHaveBeenLastCalledWith('usr_1', SID);

    sessionSvc.revokeOthers.mockResolvedValueOnce(3);
    const others = await request(await app)
      .post('/auth/sessions/revoke-others')
      .set(withSession);
    expect([others.status, others.body.data]).toEqual([200, { ended: 3 }]);
    expect(sessionSvc.revokeOthers).toHaveBeenLastCalledWith('usr_1', SID);
    expect(sessionSvc.revoke).not.toHaveBeenCalled(); // not swallowed by /sessions/:sessionId

    expect(
      (
        await request(await app)
          .delete(`/auth/sessions/${SID}`)
          .set(withSession)
      ).status,
    ).toBe(204);
    expect(sessionSvc.revoke).toHaveBeenLastCalledWith('usr_1', SID);
    sessionSvc.revoke.mockRejectedValueOnce(new Error('SESSION_NOT_FOUND'));
    expect(
      (
        await request(await app)
          .delete(`/auth/sessions/${SID}`)
          .set(withSession)
      ).status,
    ).toBe(404);
    expect(
      (
        await request(await app)
          .delete('/auth/sessions/nope')
          .set(withSession)
      ).status,
    ).toBe(400);
    expect((await request(await app).get('/auth/sessions')).status).toBe(401);

    await request(await app)
      .post('/auth/logout')
      .set('cookie', 'refresh_token=the-cookie');
    expect(sessionSvc.endByRefreshToken).toHaveBeenLastCalledWith('the-cookie');
  });

  it('POST /auth/login sets the refresh cookie + X-Access-Token and returns the envelope', async () => {
    authSvc.login.mockResolvedValueOnce(tokens);
    const res = await request(await app)
      .post('/auth/login')
      .send({ email: 'u@x.test', password: 'p' });
    expect(res.status).toBe(200);
    expect(res.body.data.accessToken).toBe('acc');
    expect(res.headers['x-access-token']).toBe('acc');
    expect(res.headers['set-cookie'][0]).toMatch(/^refresh_token=ref; Max-Age=2592000; Path=\/; SameSite=Lax; HttpOnly$/);
    expect(recordSafe).toHaveBeenCalledWith(expect.objectContaining({ action: 'auth.login' }));
  });

  it('POST /auth/login → 401 on bad credentials', async () => {
    authSvc.login.mockRejectedValueOnce(new Error('INVALID_CREDENTIALS'));
    const res = await request(await app)
      .post('/auth/login')
      .send({ email: 'u@x.test', password: 'bad' });
    expect(res.status).toBe(401);
    expect(res.body.error).toBe('UNAUTHORIZED');
  });

  it('POST /auth/refresh uses only the cookie; 401 when missing/invalid', async () => {
    sessionSvc.refresh.mockResolvedValue(tokens);
    const csrf = { 'x-requested-with': 'XMLHttpRequest' };
    await request(await app)
      .post('/auth/refresh')
      .set('cookie', 'refresh_token=from-cookie')
      .set(csrf)
      .send({ refreshToken: 'from-body' });
    expect(sessionSvc.refresh).toHaveBeenLastCalledWith('from-cookie');
    expect(
      (
        await request(await app)
          .post('/auth/refresh')
          .set(csrf)
          .send({})
      ).status,
    ).toBe(401);
    sessionSvc.refresh.mockRejectedValueOnce(new Error('INVALID_REFRESH_TOKEN'));
    expect(
      (
        await request(await app)
          .post('/auth/refresh')
          .set('cookie', 'refresh_token=x')
          .set(csrf)
          .send({})
      ).status,
    ).toBe(401);
  });

  it('refresh tokens never appear in response bodies and are not accepted from the body (KI-42)', async () => {
    authSvc.login.mockResolvedValueOnce(tokens);
    sessionSvc.refresh.mockResolvedValueOnce(tokens);
    authSvc.exchangeOAuthLoginCode.mockResolvedValueOnce({ user: { id: 'usr_1', email: 'u@x.test' } });
    userSvc.register.mockResolvedValueOnce(tokens).mockResolvedValueOnce(tokens);
    authSvc.login.mockResolvedValueOnce(tokens);
    const csrf = { 'x-requested-with': 'XMLHttpRequest' };
    const responses = [
      await request(await app)
        .post('/auth/login')
        .send({ email: 'u@x.test', password: 'p' }),
      await request(await app)
        .post('/auth/refresh')
        .set('cookie', 'refresh_token=c')
        .set(csrf)
        .send({}),
      await request(await app)
        .post('/auth/oauth/exchange')
        .send({ code: 'x'.repeat(43) }),
      await request(await app)
        .post('/auth/register')
        .send({ email: 'a@b.co', password: 'password1', name: 'Al' }),
      await request(await app)
        .post('/users/register')
        .send({ email: 'a@b.co', password: 'password1', name: 'Al' }),
      await request(await app)
        .post('/users/login')
        .send({ email: 'a@b.co', password: 'password1' }),
    ];
    for (const res of responses) {
      expect(res.status).toBeLessThan(300);
      expect(JSON.stringify(res.body)).not.toContain('ref');
      expect(JSON.stringify(res.body)).toContain('acc');
      expect(res.headers['set-cookie'][0]).toContain('refresh_token=ref');
    }

    sessionSvc.refresh.mockClear();
    const bodyOnly = await request(await app)
      .post('/auth/refresh')
      .set(csrf)
      .send({ refreshToken: 'from-body' });
    expect(bodyOnly.status).toBe(401);
    expect(sessionSvc.refresh).not.toHaveBeenCalled();
  });

  it('refreshing with only the cookie requires x-requested-with, so other sites cannot trigger it (KI-17)', async () => {
    sessionSvc.refresh.mockClear();
    const res = await request(await app)
      .post('/auth/refresh')
      .set('cookie', 'refresh_token=from-cookie')
      .send({});
    expect(res.status).toBe(403);
    expect(sessionSvc.refresh).not.toHaveBeenCalled();
  });

  it('the refresh cookie is httpOnly, SameSite=Lax, path /, 30 days (KI-17)', async () => {
    authSvc.login.mockResolvedValueOnce(tokens);
    const res = await request(await app)
      .post('/auth/login')
      .send({ email: 'u@x.test', password: 'p' });
    const cookie = res.headers['set-cookie'][0];
    expect(cookie).toMatch(/^refresh_token=ref; Max-Age=2592000; Path=\/; SameSite=Lax; HttpOnly/);
    expect(cookie).not.toContain('Secure'); // NODE_ENV=test; production defaults to Secure
  });

  it('POST /auth/logout clears the cookie', async () => {
    const res = await request(await app).post('/auth/logout');
    expect(res.status).toBe(204);
    expect(res.headers['set-cookie'][0]).toContain('refresh_token=; Max-Age=0');
  });

  it('GET /auth/oauth/providers lists only the configured providers, so the UI hides the rest (KI-48)', async () => {
    const res = await request(await app).get('/auth/oauth/providers');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ providers: ['github'] });
  });

  it('OAuth start: redirect, 503 unconfigured, 400 unsupported', async () => {
    authSvc.buildOAuthAuthorizationUrl.mockResolvedValueOnce('https://accounts.google.com/x');
    const ok = await request(await app).get('/auth/oauth/Google/start?mode=register');
    expect(ok.status).toBe(302);
    expect(authSvc.buildOAuthAuthorizationUrl).toHaveBeenCalledWith('google', 'register');
    authSvc.buildOAuthAuthorizationUrl.mockRejectedValueOnce(new Error('OAUTH_NOT_CONFIGURED'));
    expect((await request(await app).get('/auth/oauth/google/start')).status).toBe(503);
    authSvc.buildOAuthAuthorizationUrl.mockRejectedValueOnce(new Error('UNSUPPORTED_PROVIDER'));
    expect((await request(await app).get('/auth/oauth/foo/start')).status).toBe(400);
  });

  it('OAuth callback: 400 without code/state or on provider failure, 302 on success', async () => {
    expect((await request(await app).get('/auth/oauth/google/callback?code=c')).status).toBe(400);
    authSvc.handleOAuthCallback.mockRejectedValueOnce(new Error('INVALID_OAUTH_STATE'));
    expect((await request(await app).get('/auth/oauth/google/callback?code=c&state=s')).status).toBe(400);
    authSvc.handleOAuthCallback.mockResolvedValueOnce(tokens);
    const ok = await request(await app).get('/auth/oauth/google/callback?code=c&state=s');
    expect(ok.status).toBe(302);
    expect(ok.headers.location.startsWith('http://web/oauth/callback')).toBe(true);
  });

  it('OAuth callback redirects with a one-time code, never the tokens (KI-4)', async () => {
    authSvc.handleOAuthCallback.mockResolvedValueOnce(tokens);
    const res = await request(await app).get('/auth/oauth/google/callback?code=c&state=s');
    expect(res.headers.location).not.toMatch(/accessToken|refreshToken|acc|ref=/);
    expect(res.headers.location).toBe(`http://web/oauth/callback?code=${'C'.repeat(43)}&provider=google`);
    expect(authSvc.createOAuthLoginCode).toHaveBeenCalledWith(tokens);
    expect(res.headers['set-cookie']).toBeUndefined();
  });

  it('POST /auth/oauth/exchange swaps a valid code for tokens and sets the refresh cookie', async () => {
    authSvc.exchangeOAuthLoginCode.mockResolvedValueOnce({ user: { id: 'usr_1', email: 'u@x.test' } });
    const res = await request(await app)
      .post('/auth/oauth/exchange')
      .send({ code: 'x'.repeat(43) });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ accessToken: 'acc' });
    expect(res.headers['set-cookie'][0]).toContain('refresh_token=ref');
    expect(authSvc.exchangeOAuthLoginCode).toHaveBeenCalledWith('x'.repeat(43));
  });

  it('POST /auth/oauth/exchange: 400 for a missing or malformed code, 401 for an unknown/used one', async () => {
    expect(
      (
        await request(await app)
          .post('/auth/oauth/exchange')
          .send({})
      ).status,
    ).toBe(400);
    expect(
      (
        await request(await app)
          .post('/auth/oauth/exchange')
          .send({ code: 'short' })
      ).status,
    ).toBe(400);
    expect(
      (
        await request(await app)
          .post('/auth/oauth/exchange')
          .send({ code: 'a'.repeat(42) + '!' })
      ).status,
    ).toBe(400);
    authSvc.exchangeOAuthLoginCode.mockRejectedValueOnce(new Error('INVALID_OAUTH_CODE'));
    const used = await request(await app)
      .post('/auth/oauth/exchange')
      .send({ code: 'y'.repeat(43) });
    expect(used.status).toBe(401);
    expect(used.body.error).toBe('UNAUTHORIZED');
  });

  it('POST /keys/rum and the deprecated /auth/keys, /auth/rum-keys: 401 unauthenticated, owner-only, 201 with the key (ADR-0007)', async () => {
    expect(
      (
        await request(await app)
          .post('/keys/rum')
          .send({ projectId: PROJECT_A })
      ).status,
    ).toBe(401);
    expect(
      (
        await request(await app)
          .post('/keys/rum')
          .set(bearer)
          .send({ projectId: 'proj_notmine000000000000000' })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(await app)
          .post('/keys/rum')
          .set(bearer)
          .send({ projectId: PROJECT_A, allowedOrigins: ['not a url'] })
      ).status,
    ).toBe(400);
    const rum = await request(await app)
      .post('/keys/rum')
      .set(bearer)
      .send({ projectId: PROJECT_A, allowedOrigins: ['https://A.example/'] });
    expect(rum.status).toBe(201);
    expect(rum.body.data).toMatchObject({ key: 'rum_newkey', keyId: 8, allowedOrigins: ['https://a.example'] });
    expect(rum.headers.deprecation).toBeUndefined();

    expect(
      (
        await request(await app)
          .post('/auth/keys')
          .send({ projectId: PROJECT_A })
      ).status,
    ).toBe(401);
    expect(
      (
        await request(await app)
          .post('/auth/keys')
          .set(bearer)
          .send({ projectId: 'proj_notmine000000000000000' })
      ).status,
    ).toBe(403);
    const key = await request(await app)
      .post('/auth/keys')
      .set(bearer)
      .send({ projectId: PROJECT_A });
    expect(key.status).toBe(201);
    // Old response field kept; one implementation underneath (the keys module).
    expect(key.body.data).toMatchObject({ key: 'pk_test_newkey', keyId: 7, label: 'API key' });
    expect(keysSvc.create).toHaveBeenCalledWith('usr_1', { projectId: PROJECT_A, label: 'API key' });
    expect(key.headers.link).toBe('</api/v1/keys>; rel="successor-version"');

    const legacyRum = await request(await app)
      .post('/auth/rum-keys')
      .set(bearer)
      .send({ projectId: PROJECT_A });
    expect(legacyRum.status).toBe(201);
    expect(legacyRum.body.data.key).toBe('rum_newkey');
    expect(legacyRum.headers.link).toBe('</api/v1/keys/rum>; rel="successor-version"');
  });

  it('every deprecated alias says so and names its successor; canonical routes do not (ADR-0007)', async () => {
    userSvc.register.mockResolvedValue(tokens);
    authSvc.login.mockResolvedValue(tokens);
    userSvc.listProjectMembers.mockResolvedValue([]);
    const pairs: Array<[string, string, string, string]> = [
      ['post', '/users/register', '/auth/register', '/api/v1/auth/register'],
      ['post', '/users/login', '/auth/login', '/api/v1/auth/login'],
      ['post', '/users/logout', '/auth/logout', '/api/v1/auth/logout'],
      ['get', `/users/${PROJECT_A}/members`, `/projects/${PROJECT_A}/members`, `/api/v1/projects/${PROJECT_A}/members`],
    ];
    const body = { email: 'a@b.co', password: 'password1', name: 'Al' };
    for (const [method, alias, canonical, successor] of pairs) {
      const agent = request(await app) as unknown as Record<string, (u: string) => request.Test>;
      const old = await agent[method](alias).set(bearer).send(body);
      const now = await agent[method](canonical).set(bearer).send(body);
      expect(old.status, alias).toBe(now.status);
      expect(old.status, alias).toBeLessThan(300);
      expect(old.headers.deprecation, alias).toMatch(/^@\d+$/);
      expect(new Date(old.headers.sunset).toISOString(), alias).toBe('2027-06-30T00:00:00.000Z');
      expect(old.headers.link, alias).toBe(`<${successor}>; rel="successor-version"`);
      expect(now.headers.deprecation, canonical).toBeUndefined();
    }
    userSvc.register.mockReset();
    authSvc.login.mockReset();
    userSvc.listProjectMembers.mockReset();
  });
});

describe('users routes', () => {
  it('POST /users/register → 201 and sets cookie; 409 duplicate; 400 invalid', async () => {
    userSvc.register.mockResolvedValueOnce(tokens);
    const ok = await request(await app)
      .post('/users/register')
      .send({ email: 'a@b.co', password: 'password1', name: 'Al' });
    expect(ok.status).toBe(201);
    expect(ok.headers['set-cookie'][0]).toContain('refresh_token=ref');
    userSvc.register.mockRejectedValueOnce(new Error('EMAIL_IN_USE'));
    expect(
      (
        await request(await app)
          .post('/users/register')
          .send({ email: 'a@b.co', password: 'password1', name: 'Al' })
      ).status,
    ).toBe(409);
    expect(
      (
        await request(await app)
          .post('/users/register')
          .send({ email: 'bad' })
      ).status,
    ).toBe(400);
  });

  it('users routes answer in the standard envelopes, keeping their specific error codes (KI-52)', async () => {
    const expectError = (res: request.Response, status: number, code: string) => {
      expect(res.status).toBe(status);
      expect(res.body).toMatchObject({ error: code, message: expect.any(String), requestId: expect.any(String) });
      expect(res.body.message.length).toBeGreaterThan(10);
    };

    userSvc.register.mockResolvedValueOnce(tokens);
    const ok = await request(await app)
      .post('/users/register')
      .send({ email: 'a@b.co', password: 'password1', name: 'Al' });
    expect(ok.body).toMatchObject({ data: { accessToken: 'acc', user: { id: 'usr_1' } }, meta: { requestId: expect.any(String) } });

    userSvc.register.mockRejectedValueOnce(new Error('EMAIL_IN_USE'));
    expectError(
      await request(await app)
        .post('/users/register')
        .send({ email: 'a@b.co', password: 'password1', name: 'Al' }),
      409,
      'EMAIL_IN_USE',
    );
    // /users/login is now an alias of /auth/login, so it answers like it (ADR-0007).
    authSvc.login.mockRejectedValueOnce(new Error('INVALID_CREDENTIALS'));
    expectError(
      await request(await app)
        .post('/users/login')
        .send({ email: 'a@b.co', password: 'p' }),
      401,
      'UNAUTHORIZED',
    );
    expectError(await request(await app).get('/users/me'), 401, 'UNAUTHORIZED');
    userSvc.getProfile.mockRejectedValueOnce(new Error('USER_NOT_FOUND'));
    expectError(
      await request(await app)
        .get('/users/me')
        .set(bearer),
      404,
      'USER_NOT_FOUND',
    );

    userSvc.listProjectMembers.mockResolvedValueOnce([{ userId: 'usr_1', role: 'owner' }]);
    const members = await request(await app)
      .get(`/users/${PROJECT_A}/members`)
      .set(bearer);
    expect(members.body.data).toEqual({ members: [{ userId: 'usr_1', role: 'owner' }] });
    userSvc.updateMemberRole.mockRejectedValueOnce(new Error('CANNOT_DEMOTE_LAST_OWNER'));
    expectError(
      await request(await app)
        .patch(`/users/${PROJECT_A}/members/usr_1`)
        .set(bearer)
        .send({ role: 'developer' }),
      400,
      'CANNOT_DEMOTE_LAST_OWNER',
    );
    userSvc.removeMember.mockRejectedValueOnce(new Error('CANNOT_REMOVE_LAST_OWNER'));
    expectError(
      await request(await app)
        .delete(`/users/${PROJECT_A}/members/usr_1`)
        .set(bearer),
      400,
      'CANNOT_REMOVE_LAST_OWNER',
    );
  });

  it('POST /users/login (alias of /auth/login) → 200 / 401 / 400', async () => {
    authSvc.login.mockResolvedValueOnce(tokens);
    expect(
      (
        await request(await app)
          .post('/users/login')
          .send({ email: 'a@b.co', password: 'p' })
      ).status,
    ).toBe(200);
    authSvc.login.mockRejectedValueOnce(new Error('INVALID_CREDENTIALS'));
    expect(
      (
        await request(await app)
          .post('/users/login')
          .send({ email: 'a@b.co', password: 'p' })
      ).status,
    ).toBe(401);
    expect(
      (
        await request(await app)
          .post('/users/login')
          .send({})
      ).status,
    ).toBe(400);
  });

  it('GET/PATCH /users/me', async () => {
    expect((await request(await app).get('/users/me')).status).toBe(401);
    userSvc.getProfile.mockResolvedValueOnce({ id: 'usr_1' });
    expect(
      (
        await request(await app)
          .get('/users/me')
          .set(bearer)
      ).body.data,
    ).toEqual({ profile: { id: 'usr_1' } });
    userSvc.getProfile.mockRejectedValueOnce(new Error('USER_NOT_FOUND'));
    expect(
      (
        await request(await app)
          .get('/users/me')
          .set(bearer)
      ).status,
    ).toBe(404);
    userSvc.updateProfile.mockResolvedValueOnce({ id: 'usr_1', email: 'n@x.test' });
    expect(
      (
        await request(await app)
          .patch('/users/me')
          .set(bearer)
          .send({ name: 'New', email: 'n@x.test' })
      ).status,
    ).toBe(200);
    userSvc.updateProfile.mockRejectedValueOnce(new Error('EMAIL_IN_USE'));
    expect(
      (
        await request(await app)
          .patch('/users/me')
          .set(bearer)
          .send({ name: 'New', email: 'n@x.test' })
      ).status,
    ).toBe(409);
    expect(
      (
        await request(await app)
          .patch('/users/me')
          .set(bearer)
          .send({ name: 'N' })
      ).status,
    ).toBe(400);
  });

  it('adding a member needs a confirmed email (403 EMAIL_NOT_VERIFIED); listing does not', async () => {
    emailCheck.verified = false;
    try {
      const base = `/users/${PROJECT_A}/members`;
      userSvc.listProjectMembers.mockResolvedValueOnce([]);
      expect(
        (
          await request(await app)
            .get(base)
            .set(bearer)
        ).status,
      ).toBe(200);
      const res = await request(await app)
        .post(base)
        .set(bearer)
        .send({ email: 'm@x.test', role: 'developer' });
      expect(res.status).toBe(403);
      expect(res.body.error).toBe('EMAIL_NOT_VERIFIED');
      expect(userSvc.addProjectMember).not.toHaveBeenCalled();
    } finally {
      emailCheck.verified = true;
    }
  });

  it('members: list, add (400 missing fields / 404 unknown), update, remove (400 last owner)', async () => {
    const base = `/users/${PROJECT_A}/members`;
    userSvc.listProjectMembers.mockResolvedValueOnce([{ userId: 'u' }]);
    expect(
      (
        await request(await app)
          .get(base)
          .set(bearer)
      ).body.data,
    ).toEqual({ members: [{ userId: 'u' }] });
    expect(
      (
        await request(await app)
          .post(base)
          .set(bearer)
          .send({ email: 'm@x' })
      ).status,
    ).toBe(400);
    userSvc.addProjectMember.mockRejectedValueOnce(new Error('USER_NOT_FOUND'));
    expect(
      (
        await request(await app)
          .post(base)
          .set(bearer)
          .send({ email: 'm@x.test', role: 'developer' })
      ).status,
    ).toBe(404);
    userSvc.addProjectMember.mockResolvedValueOnce({ userId: 'usr_m' });
    expect(
      (
        await request(await app)
          .post(base)
          .set(bearer)
          .send({ email: 'm@x.test', role: 'developer' })
      ).status,
    ).toBe(201);
    expect(
      (
        await request(await app)
          .patch(`${base}/usr_m`)
          .set(bearer)
          .send({})
      ).status,
    ).toBe(400);
    userSvc.updateMemberRole.mockResolvedValueOnce({ userId: 'usr_m', role: 'owner' });
    expect(
      (
        await request(await app)
          .patch(`${base}/usr_m`)
          .set(bearer)
          .send({ role: 'owner' })
      ).status,
    ).toBe(200);
    userSvc.removeMember.mockRejectedValueOnce(new Error('CANNOT_REMOVE_LAST_OWNER'));
    expect(
      (
        await request(await app)
          .delete(`${base}/usr_1`)
          .set(bearer)
      ).status,
    ).toBe(400);
    expect(
      (
        await request(await app)
          .delete(`${base}/usr_m`)
          .set(bearer)
      ).status,
    ).toBe(204);
  });

  it('members: roles must be owner or developer, emails must be valid (KI-38)', async () => {
    const base = `/users/${PROJECT_A}/members`;
    for (const role of ['superadmin', 'viewer', 'editor', '', 'Owner']) {
      const res = await request(await app)
        .post(base)
        .set(bearer)
        .send({ email: 'm@x.test', role });
      expect(res.status, role).toBe(400);
      expect(
        (
          await request(await app)
            .patch(`${base}/usr_m`)
            .set(bearer)
            .send({ role })
        ).status,
        role,
      ).toBe(400);
    }
    expect(
      (
        await request(await app)
          .post(base)
          .set(bearer)
          .send({ email: 'not-an-email', role: 'developer' })
      ).status,
    ).toBe(400);
    expect(userSvc.addProjectMember).not.toHaveBeenCalled();
    expect(userSvc.updateMemberRole).not.toHaveBeenCalled();
  });

  it('members: demoting the last owner is a 400', async () => {
    userSvc.updateMemberRole.mockRejectedValueOnce(new Error('CANNOT_DEMOTE_LAST_OWNER'));
    const res = await request(await app)
      .patch(`/users/${PROJECT_A}/members/usr_1`)
      .set(bearer)
      .send({ role: 'developer' });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('CANNOT_DEMOTE_LAST_OWNER');
  });

  it('members: non-members get 403 from the route guard', async () => {
    expect(
      (
        await request(await app)
          .get('/users/proj_notmine000000000000000/members')
          .set(bearer)
      ).status,
    ).toBe(403);
  });
});
