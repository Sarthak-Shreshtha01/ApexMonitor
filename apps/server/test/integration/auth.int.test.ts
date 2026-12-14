import { beforeAll, describe, expect, it } from 'vitest';
import { api, refreshCookieValue, registerTenant, Tenant, pgQuery } from './harness';

describe('authentication (real stack)', () => {
  let t: Tenant;
  beforeAll(async () => {
    t = await registerTenant('auth');
  });

  it('register creates the user, a default project, an owner membership and an audit entry', async () => {
    const projects = await api('GET', '/api/v1/projects', { token: t.accessToken });
    expect(projects.body.data.projects).toHaveLength(1);
    expect(projects.body.data.projects[0]).toMatchObject({ role: 'owner', name: "Test's Project" });
  });

  it('register rejects a duplicate email (409) and invalid payloads (400), on both routes', async () => {
    expect((await api('POST', '/api/v1/auth/register', { body: { email: t.email, password: 'password123', name: 'Dup' } })).status).toBe(
      409,
    );
    expect((await api('POST', '/api/v1/users/register', { body: { email: t.email, password: 'password123', name: 'Dup' } })).status).toBe(
      409,
    );
    expect((await api('POST', '/api/v1/users/register', { body: { email: 'bad', password: 'x', name: 'Y' } })).status).toBe(400);
  });

  it('login via /auth/login and its deprecated alias /users/login', async () => {
    const a = await api('POST', '/api/v1/auth/login', { body: { email: t.email, password: t.password } });
    expect(a.status).toBe(200);
    expect(a.body.data.user.id).toBe(t.userId);
    expect(a.headers.get('set-cookie')).toMatch(/refresh_token=.*HttpOnly/);
    const u = await api('POST', '/api/v1/users/login', { body: { email: t.email, password: t.password } });
    expect(u.status).toBe(200);
    expect(u.body.data.user.id).toBe(t.userId);
    expect(u.headers.get('link')).toBe('</api/v1/auth/login>; rel="successor-version"');
    expect(a.headers.get('deprecation')).toBeNull();
  });

  it('login rejects wrong passwords and unknown users with 401', async () => {
    expect((await api('POST', '/api/v1/auth/login', { body: { email: t.email, password: 'wrong-password' } })).status).toBe(401);
    expect((await api('POST', '/api/v1/auth/login', { body: { email: 'ghost@example.test', password: 'x' } })).status).toBe(401);
  });

  it('access token reads /users/me; refresh token is rejected (KI-3)', async () => {
    const me = await api('GET', '/api/v1/users/me', { token: t.accessToken });
    expect(me.status).toBe(200);
    expect(me.body.data.profile).toMatchObject({ id: t.userId, email: t.email });
    expect((await api('GET', '/api/v1/users/me', { token: t.refreshToken })).status).toBe(401);
  });

  it('refresh: cookie refresh token → new working pair; access token, garbage or body token → 401 (KI-42)', async () => {
    const csrf = { 'x-requested-with': 'XMLHttpRequest' };
    const viaCookie = await api('POST', '/api/v1/auth/refresh', { headers: { cookie: `refresh_token=${t.refreshToken}`, ...csrf } });
    expect(viaCookie.status).toBe(200);
    expect(viaCookie.body.data).not.toHaveProperty('refreshToken');
    expect((await api('GET', '/api/v1/users/me', { token: viaCookie.body.data.accessToken })).status).toBe(200);
    expect((await api('POST', '/api/v1/auth/refresh', { headers: { cookie: `refresh_token=${t.accessToken}`, ...csrf } })).status).toBe(
      401,
    );
    expect((await api('POST', '/api/v1/auth/refresh', { headers: { cookie: 'refresh_token=garbage', ...csrf } })).status).toBe(401);
    expect((await api('POST', '/api/v1/auth/refresh', { body: { refreshToken: t.refreshToken }, headers: csrf })).status).toBe(401);
    expect((await api('POST', '/api/v1/auth/refresh', {})).status).toBe(401);
  });

  it('register and login bodies never contain the refresh token (KI-42)', async () => {
    const login = await api('POST', '/api/v1/auth/login', { body: { email: t.email, password: t.password } });
    const usersLogin = await api('POST', '/api/v1/users/login', { body: { email: t.email, password: t.password } });
    const reg = await api('POST', '/api/v1/auth/register', {
      body: { email: `ki42-${crypto.randomUUID()}@example.test`, password: 'correct-horse-battery', name: 'Ki Fortytwo' },
    });
    for (const res of [login, usersLogin, reg]) {
      expect(res.status).toBeLessThan(300);
      expect(JSON.stringify(res.body)).not.toMatch(/refreshToken|"token"/);
      expect(res.headers.get('set-cookie')).toMatch(/refresh_token=[^;]+;.*HttpOnly/);
    }
  });

  it('profile update persists and rejects taken emails', async () => {
    const other = await registerTenant('other');
    const ok = await api('PATCH', '/api/v1/users/me', {
      token: t.accessToken,
      body: { name: 'Renamed', email: t.email, company: 'Acme', timezone: 'Asia/Kolkata' },
    });
    expect(ok.status).toBe(200);
    expect(ok.body.data.profile).toMatchObject({ name: 'Renamed', company: 'Acme', timezone: 'Asia/Kolkata' });
    expect((await api('PATCH', '/api/v1/users/me', { token: t.accessToken, body: { name: 'X Y', email: other.email } })).status).toBe(409);
  });

  it('browser flow: the httpOnly cookie alone renews the session, only with x-requested-with (KI-17)', async () => {
    const login = await api('POST', '/api/v1/auth/login', { body: { email: t.email, password: t.password } });
    const setCookie = login.headers.get('set-cookie')!;
    expect(setCookie).toMatch(/refresh_token=[^;]+; Max-Age=2592000; Path=\/; SameSite=Lax; HttpOnly/);
    const cookie = setCookie.split(';')[0];

    const blocked = await api('POST', '/api/v1/auth/refresh', { body: {}, headers: { cookie } });
    expect(blocked.status).toBe(403); // a cross-site form post can't add the header

    const renewed = await api('POST', '/api/v1/auth/refresh', { body: {}, headers: { cookie, 'x-requested-with': 'XMLHttpRequest' } });
    expect(renewed.status).toBe(200);
    expect((await api('GET', '/api/v1/users/me', { token: renewed.body.data.accessToken })).status).toBe(200);
    expect(renewed.headers.get('set-cookie')).toContain('refresh_token='); // rotated

    const logout = await api('POST', '/api/v1/auth/logout');
    expect(logout.headers.get('set-cookie')).toContain('refresh_token=; Max-Age=0');
  });

  it('logout clears the refresh cookie', async () => {
    const res = await api('POST', '/api/v1/auth/logout');
    expect(res.status).toBe(204);
    expect(res.headers.get('set-cookie')).toContain('Max-Age=0');
  });

  it('OAuth login codes: exchanged once for working tokens, then refused (KI-4)', async () => {
    const { AuthService } = await import('@modules/auth/auth.service');
    const signedIn = { user: { id: t.userId, email: t.email } };
    const code = await new AuthService().createOAuthLoginCode(signedIn);

    // The exchange starts a recorded session: its own tokens, its own row.
    const first = await api('POST', '/api/v1/auth/oauth/exchange', { body: { code } });
    expect(first.status).toBe(200);
    expect(Object.keys(first.body.data)).toEqual(['accessToken']);
    expect(first.headers.get('set-cookie')).toContain('refresh_token=');
    expect((await api('GET', '/api/v1/users/me', { token: first.body.data.accessToken })).status).toBe(200);

    expect((await api('POST', '/api/v1/auth/oauth/exchange', { body: { code } })).status).toBe(401);
    expect((await api('POST', '/api/v1/auth/oauth/exchange', { body: { code: 'nope' } })).status).toBe(400);

    // With two-factor on, the provider's word is not enough: a challenge, no tokens, no cookie.
    await pgQuery(`UPDATE users SET totp_enabled_at = NOW() WHERE id = $1`, [t.userId]);
    try {
      const gated = await new AuthService().createOAuthLoginCode(signedIn);
      const res = await api('POST', '/api/v1/auth/oauth/exchange', { body: { code: gated } });
      expect(res.body.data).toEqual({ mfaRequired: true, mfaToken: expect.any(String) });
      expect(res.headers.get('set-cookie')).toBeNull();
    } finally {
      await pgQuery(`UPDATE users SET totp_enabled_at = NULL WHERE id = $1`, [t.userId]);
    }
  });

  it('sessions: each sign-in is listed; signing one out or all others stops their tokens at once (P4a)', async () => {
    const csrf = { 'x-requested-with': 'XMLHttpRequest' };
    const signIn = async (ua: string) => {
      const res = await api('POST', '/api/v1/auth/login', {
        body: { email: t.email, password: t.password },
        headers: { 'user-agent': ua },
      });
      expect(res.status).toBe(200);
      return { access: res.body.data.accessToken as string, refresh: refreshCookieValue(res.headers) };
    };
    const refresh = (token: string) => api('POST', '/api/v1/auth/refresh', { headers: { cookie: `refresh_token=${token}`, ...csrf } });
    const laptop = await signIn(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
    );
    const phone = await signIn(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
    );
    const tablet = await signIn('Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0');

    const listed = await api('GET', '/api/v1/auth/sessions', { token: laptop.access });
    expect(listed.status).toBe(200);
    const mine = listed.body.data.sessions as { id: string; device: string; current: boolean }[];
    const current = mine.find((x) => x.current)!;
    expect(current.device).toBe('Chrome on macOS');
    expect(mine.map((x) => x.device)).toEqual(expect.arrayContaining(['Safari on iOS', 'Firefox on Linux']));

    // Sign the phone out: its refresh token and its live access token both stop.
    const phoneId = mine.find((x) => x.device === 'Safari on iOS')!.id;
    expect((await api('DELETE', `/api/v1/auth/sessions/${phoneId}`, { token: laptop.access })).status).toBe(204);
    expect((await refresh(phone.refresh)).status).toBe(401);
    expect((await api('GET', '/api/v1/users/me', { token: phone.access })).status).toBe(401);
    expect((await api('DELETE', `/api/v1/auth/sessions/${phoneId}`, { token: laptop.access })).status).toBe(404);

    // Another user cannot see or end these sessions.
    const other = await registerTenant('sessions-other');
    expect(
      (await api('GET', '/api/v1/auth/sessions', { token: other.accessToken })).body.data.sessions.map((x: { id: string }) => x.id),
    ).not.toContain(current.id);
    expect((await api('DELETE', `/api/v1/auth/sessions/${current.id}`, { token: other.accessToken })).status).toBe(404);

    // Everywhere else: the tablet stops, this laptop keeps working and can still refresh.
    const others = await api('POST', '/api/v1/auth/sessions/revoke-others', { token: laptop.access });
    expect(others.body.data.ended).toBeGreaterThanOrEqual(1);
    expect((await refresh(tablet.refresh)).status).toBe(401);
    expect((await api('GET', '/api/v1/users/me', { token: tablet.access })).status).toBe(401);
    expect((await api('GET', '/api/v1/users/me', { token: laptop.access })).status).toBe(200);
    const renewed = await refresh(laptop.refresh);
    expect(renewed.status).toBe(200);
    expect((await api('GET', '/api/v1/auth/sessions', { token: renewed.body.data.accessToken })).body.data.sessions).toEqual([
      expect.objectContaining({ id: current.id, current: true }),
    ]);

    // Signing out ends the session server-side: the copied refresh token no longer works.
    await api('POST', '/api/v1/auth/logout', { headers: { cookie: `refresh_token=${laptop.refresh}` } });
    expect((await refresh(laptop.refresh)).status).toBe(401);
  });

  it('OAuth start without provider configuration → 503; unknown provider → 400; callback validation → 400', async () => {
    expect((await api('GET', '/api/v1/auth/oauth/google/start')).status).toBe(503);
    expect((await api('GET', '/api/v1/auth/oauth/myspace/start')).status).toBe(400);
    expect((await api('GET', '/api/v1/auth/oauth/google/callback')).status).toBe(400);
  });

  it('audit log records sign-up and login', async () => {
    const { pgQuery, waitFor } = await import('./harness');
    // Audit rows are written fire-and-forget after each response.
    const expected = ['user.registered', 'auth.login'];
    await waitFor(
      async () => {
        const rows = await pgQuery<{ action: string }>('SELECT action FROM audit_logs WHERE actor_user_id = $1', [t.userId]);
        return expected.every((a) => rows.some((r) => r.action === a));
      },
      { label: 'auth audit rows' },
    );
  });

  it('request logs never contain issued tokens (set-cookie / x-access-token) (KI-35)', async () => {
    const pino = (await import('pino')).default;
    const { logger } = await import('@shared/utils/logger');
    // Capture exactly what pino serialises to its destination.
    const stream = (logger as any)[pino.symbols.streamSym];
    const originalWrite = stream.write;
    const lines: string[] = [];
    const level = logger.level;
    logger.level = 'info';
    stream.write = (chunk: string) => {
      lines.push(String(chunk));
      return true;
    };
    try {
      const login = await api('POST', '/api/v1/auth/login', { body: { email: t.email, password: t.password } });
      await new Promise((r) => setTimeout(r, 50));
      const token = login.body.data.accessToken as string;
      expect(lines.join('').length).toBeGreaterThan(0);
      expect(lines.some((l) => l.includes(token))).toBe(false);
    } finally {
      stream.write = originalWrite;
      logger.level = level;
    }
  });
});
