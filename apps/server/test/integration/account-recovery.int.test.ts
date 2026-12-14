import { beforeAll, describe, expect, it } from 'vitest';
import { api, pgQuery, refreshCookieValue, registerTenant, Tenant } from './harness';

/** The newest queued email to `to`, and the token in its link. */
async function lastMail(to: string): Promise<{ subject: string; text: string; token: string }> {
  const [row] = await pgQuery<{ payload: { subject: string; text: string } }>(
    `SELECT payload FROM outbox WHERE topic = 'email.send' AND payload->>'to' = $1 ORDER BY id DESC LIMIT 1`,
    [to],
  );
  if (!row) throw new Error(`no email queued for ${to}`);
  const token = /token=([A-Za-z0-9_-]+)/.exec(row.payload.text)?.[1] ?? '';
  return { ...row.payload, token };
}

const mailCount = async (to: string) =>
  Number((await pgQuery(`SELECT COUNT(*) AS n FROM outbox WHERE topic = 'email.send' AND payload->>'to' = $1`, [to]))[0].n);

/** Lets the per-user throttle (one email a minute) pass, as if the last link was sent earlier. */
const ageTokens = (userId: string) =>
  pgQuery(`UPDATE account_tokens SET created_at = created_at - INTERVAL '2 minutes' WHERE user_id = $1`, [userId]);

describe('account recovery and email verification (real stack, P4a)', () => {
  let t: Tenant;
  beforeAll(async () => {
    t = await registerTenant('recover');
  });

  it('sign-up queues a verification email with the account, and the profile is unverified', async () => {
    const mail = await lastMail(t.email);
    expect(mail.subject).toBe('Confirm your email for ApexMonitor');
    expect(mail.text).toContain('http://localhost:3001/verify-email?token=');
    const [token] = await pgQuery(`SELECT token_hash, purpose, used_at FROM account_tokens WHERE user_id = $1`, [t.userId]);
    expect(token).toMatchObject({ purpose: 'email_verification', used_at: null });
    expect(token.token_hash).not.toBe(mail.token); // only the hash is stored
    const me = await api('GET', '/api/v1/users/me', { token: t.accessToken });
    expect(me.body.data.profile.emailVerifiedAt).toBeNull();
  });

  it('the verification link verifies once; a second use or a made-up token is 400', async () => {
    const { token } = await lastMail(t.email);
    expect((await api('POST', '/api/v1/auth/email/verify', { body: { token } })).status).toBe(200);
    const me = await api('GET', '/api/v1/users/me', { token: t.accessToken });
    expect(me.body.data.profile.emailVerifiedAt).toEqual(expect.any(String));
    const again = await api('POST', '/api/v1/auth/email/verify', { body: { token } });
    expect(again.status).toBe(400);
    expect(again.body.error).toBe('INVALID_TOKEN');
    expect((await api('POST', '/api/v1/auth/email/verify', { body: { token: 'x'.repeat(43) } })).status).toBe(400);
  });

  it('resend: verified users get nothing; changing the email makes it unverified and a new link goes to the new address', async () => {
    const before = await mailCount(t.email);
    const res = await api('POST', '/api/v1/auth/email/verification', { token: t.accessToken });
    expect(res.status).toBe(202);
    expect(res.body.data).toEqual({ alreadyVerified: true, sent: false });
    expect(await mailCount(t.email)).toBe(before);

    const newEmail = `moved-${t.email}`;
    const patch = await api('PATCH', '/api/v1/users/me', { token: t.accessToken, body: { name: 'Test recover', email: newEmail } });
    expect(patch.status).toBe(200);
    expect(patch.body.data.profile.emailVerifiedAt).toBeNull();
    await ageTokens(t.userId);
    const sent = await api('POST', '/api/v1/auth/email/verification', { token: t.accessToken });
    expect(sent.body.data).toEqual({ alreadyVerified: false, sent: true });
    const mail = await lastMail(newEmail);

    // A link sent to the old address no longer verifies the account once the email has changed.
    await api('PATCH', '/api/v1/users/me', { token: t.accessToken, body: { name: 'Test recover', email: t.email } });
    expect((await api('POST', '/api/v1/auth/email/verify', { body: { token: mail.token } })).status).toBe(400);
  });

  it('forgot-password answers 202 the same way for unknown emails and queues nothing for them', async () => {
    const ghost = `ghost-${Date.now()}@example.test`;
    const unknown = await api('POST', '/api/v1/auth/password/forgot', { body: { email: ghost } });
    expect(unknown.status).toBe(202);
    expect(await mailCount(ghost)).toBe(0);
    expect((await api('POST', '/api/v1/auth/password/forgot', { body: { email: 'not-an-email' } })).status).toBe(400);
  });

  it('reset: link checks as valid, sets the new password, signs out old sessions, and works only once', async () => {
    const u = await registerTenant('reset');
    await ageTokens(u.userId);
    const forgot = await api('POST', '/api/v1/auth/password/forgot', { body: { email: u.email.toUpperCase() } });
    expect(forgot.status).toBe(202);
    const mail = await lastMail(u.email);
    expect(mail.subject).toBe('Reset your ApexMonitor password');

    expect((await api('POST', '/api/v1/auth/password/reset/check', { body: { token: mail.token } })).body.data).toEqual({ valid: true });

    // Refresh tokens are compared to the reset time in whole seconds: let one tick pass.
    await new Promise((r) => setTimeout(r, 1100));
    const reset = await api('POST', '/api/v1/auth/password/reset', { body: { token: mail.token, password: 'brand-new-password' } });
    expect(reset.status).toBe(200);
    expect(reset.headers.get('set-cookie')).toMatch(/refresh_token=;/);

    const csrf = { 'x-requested-with': 'XMLHttpRequest' };
    expect((await api('POST', '/api/v1/auth/refresh', { headers: { cookie: `refresh_token=${u.refreshToken}`, ...csrf } })).status).toBe(
      401,
    );
    // Old access tokens stop now too, not when they expire (sessions are ended by the reset).
    expect((await api('GET', '/api/v1/users/me', { token: u.accessToken })).status).toBe(401);
    const [{ live }] = await pgQuery<{ live: number }>(
      `SELECT COUNT(*)::int AS live FROM user_sessions WHERE user_id = $1 AND revoked_at IS NULL`,
      [u.userId],
    );
    expect(live).toBe(0);
    expect((await api('POST', '/api/v1/auth/login', { body: { email: u.email, password: u.password } })).status).toBe(401);
    const login = await api('POST', '/api/v1/auth/login', { body: { email: u.email, password: 'brand-new-password' } });
    expect(login.status).toBe(200);
    // a session started after the reset refreshes normally
    const fresh = refreshCookieValue(login.headers);
    expect((await api('POST', '/api/v1/auth/refresh', { headers: { cookie: `refresh_token=${fresh}`, ...csrf } })).status).toBe(200);

    expect((await api('POST', '/api/v1/auth/password/reset/check', { body: { token: mail.token } })).body.data).toEqual({ valid: false });
    expect((await api('POST', '/api/v1/auth/password/reset', { body: { token: mail.token, password: 'another-password' } })).status).toBe(
      400,
    );
    // following the emailed link proved the address
    const me = await api('GET', '/api/v1/users/me', { token: login.body.data.accessToken });
    expect(me.body.data.profile.emailVerifiedAt).toEqual(expect.any(String));
  });

  it('a new reset link retires the previous one; expired links fail; requests are throttled per user', async () => {
    const u = await registerTenant('relink');
    await ageTokens(u.userId);
    await api('POST', '/api/v1/auth/password/forgot', { body: { email: u.email } });
    const first = await lastMail(u.email);

    // within a minute: answered the same, nothing new sent
    const count = await mailCount(u.email);
    expect((await api('POST', '/api/v1/auth/password/forgot', { body: { email: u.email } })).status).toBe(202);
    expect(await mailCount(u.email)).toBe(count);

    await ageTokens(u.userId);
    await api('POST', '/api/v1/auth/password/forgot', { body: { email: u.email } });
    const second = await lastMail(u.email);
    expect(second.token).not.toBe(first.token);
    expect((await api('POST', '/api/v1/auth/password/reset', { body: { token: first.token, password: 'new-password-1' } })).status).toBe(
      400,
    );

    await pgQuery(`UPDATE account_tokens SET expires_at = NOW() - INTERVAL '1 second' WHERE user_id = $1`, [u.userId]);
    expect((await api('POST', '/api/v1/auth/password/reset', { body: { token: second.token, password: 'new-password-1' } })).status).toBe(
      400,
    );
  });

  it('two concurrent resets with one link: exactly one succeeds', async () => {
    const u = await registerTenant('race');
    await ageTokens(u.userId);
    await api('POST', '/api/v1/auth/password/forgot', { body: { email: u.email } });
    const { token } = await lastMail(u.email);
    const results = await Promise.all(
      ['race-password-a', 'race-password-b'].map((password) => api('POST', '/api/v1/auth/password/reset', { body: { token, password } })),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
  });
});
