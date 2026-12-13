import { beforeAll, describe, expect, it } from 'vitest';
import { totpCode, totpStep } from '@shared/auth/totp';
import { api, pgQuery, redisClient, registerTenant, Tenant } from './harness';

const login = (t: Tenant) => api('POST', '/api/v1/auth/login', { body: { email: t.email, password: t.password } });
const second = (mfaToken: string, code: string) => api('POST', '/api/v1/auth/login/2fa', { body: { mfaToken, code } });
/** Lets the next code be accepted again, as if the last one was used a while ago. */
const forgetLastStep = (t: Tenant) => pgQuery(`UPDATE users SET totp_last_step = NULL WHERE id = $1`, [t.userId]);

describe('two-factor sign-in (real stack, P4a)', () => {
  let t: Tenant;
  let secret: string;
  let recoveryCodes: string[];

  beforeAll(async () => {
    t = await registerTenant('mfa');
  });

  it('is off by default: the profile says so and a password signs in', async () => {
    const me = await api('GET', '/api/v1/users/me', { token: t.accessToken });
    expect(me.body.data.profile.twoFactorEnabled).toBe(false);
    expect((await api('GET', '/api/v1/auth/2fa', { token: t.accessToken })).body.data).toEqual({ enabled: false, recoveryCodesLeft: 0 });
    const res = await login(t);
    expect(res.status).toBe(200);
    expect(res.body.data.accessToken).toEqual(expect.any(String));
  });

  it('setup gives a key to scan; a wrong code does not turn it on; the right one does, once, with 10 recovery codes', async () => {
    const setup = await api('POST', '/api/v1/auth/2fa/setup', { token: t.accessToken });
    expect(setup.status).toBe(200);
    secret = setup.body.data.secret;
    expect(setup.body.data.otpauthUri).toContain(`secret=${secret}`);

    const wrong = await api('POST', '/api/v1/auth/2fa/enable', {
      token: t.accessToken,
      body: { code: '000000' === totpCode(secret, totpStep()) ? '111111' : '000000' },
    });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error).toBe('INVALID_MFA_CODE');

    const on = await api('POST', '/api/v1/auth/2fa/enable', { token: t.accessToken, body: { code: totpCode(secret, totpStep()) } });
    expect(on.status).toBe(200);
    recoveryCodes = on.body.data.recoveryCodes;
    expect(recoveryCodes).toHaveLength(10);

    const [row] = await pgQuery(`SELECT totp_secret_enc, totp_enabled_at FROM users WHERE id = $1`, [t.userId]);
    expect(row.totp_enabled_at).not.toBeNull();
    expect(row.totp_secret_enc).not.toContain(secret); // stored encrypted
    const stored = await pgQuery(`SELECT code_hash FROM mfa_recovery_codes WHERE user_id = $1`, [t.userId]);
    expect(stored).toHaveLength(10);
    expect(stored.map((r) => r.code_hash)).not.toContain(recoveryCodes[0]);

    const [mail] = await pgQuery(`SELECT payload FROM outbox WHERE topic = 'email.send' AND payload->>'to' = $1 ORDER BY id DESC LIMIT 1`, [
      t.email,
    ]);
    expect(mail.payload.subject).toBe('Two-factor sign-in is on for your ApexMonitor account');

    expect((await api('POST', '/api/v1/auth/2fa/setup', { token: t.accessToken })).status).toBe(409);
    expect((await api('GET', '/api/v1/users/me', { token: t.accessToken })).body.data.profile.twoFactorEnabled).toBe(true);
  });

  it('a password alone now gives no session, only a challenge; the code completes it', async () => {
    const first = await login(t);
    expect(first.status).toBe(200);
    expect(first.body.data).toEqual({ mfaRequired: true, mfaToken: expect.any(String) });
    expect(first.headers.get('set-cookie')).toBeNull();
    expect(first.headers.get('x-access-token')).toBeNull();

    await forgetLastStep(t);
    const done = await second(first.body.data.mfaToken, totpCode(secret, totpStep()));
    expect(done.status).toBe(200);
    expect(done.body.data.accessToken).toEqual(expect.any(String));
    expect(done.body.data.user.id).toBe(t.userId);
    expect(done.headers.get('set-cookie')).toContain('refresh_token=');

    // The challenge works once.
    await forgetLastStep(t);
    expect((await second(first.body.data.mfaToken, totpCode(secret, totpStep()))).body.error).toBe('MFA_EXPIRED');
  });

  it('a code is accepted only once (no replay), even on a new challenge', async () => {
    await forgetLastStep(t);
    const code = totpCode(secret, totpStep());
    const a = await login(t);
    expect((await second(a.body.data.mfaToken, code)).status).toBe(200);
    const b = await login(t);
    const replay = await second(b.body.data.mfaToken, code);
    expect(replay.status).toBe(401);
    expect(replay.body.error).toBe('INVALID_MFA_CODE');
  });

  it('five wrong codes end the challenge, so guessing needs the password again', async () => {
    const c = await login(t);
    for (let i = 0; i < 4; i++) expect((await second(c.body.data.mfaToken, '000000')).body.error).toBe('INVALID_MFA_CODE');
    // The fifth wrong one uses the last attempt; afterwards even the right code is refused.
    await second(c.body.data.mfaToken, '000000');
    await forgetLastStep(t);
    expect((await second(c.body.data.mfaToken, totpCode(secret, totpStep()))).body.error).toBe('MFA_EXPIRED');
  });

  it('challenges expire', async () => {
    const c = await login(t);
    const redis = await redisClient();
    const keys = await redis.keys('mfa:challenge:*');
    for (const k of keys) await redis.expire(k, 1);
    await new Promise((r) => setTimeout(r, 1100));
    await forgetLastStep(t);
    expect((await second(c.body.data.mfaToken, totpCode(secret, totpStep()))).body.error).toBe('MFA_EXPIRED');
  });

  it('a recovery code signs in once (any case, with or without the dash)', async () => {
    const code = recoveryCodes[0];
    const a = await login(t);
    expect((await second(a.body.data.mfaToken, code.toUpperCase().replace('-', ''))).status).toBe(200);
    const b = await login(t);
    expect((await second(b.body.data.mfaToken, code)).status).toBe(401);
    expect((await api('GET', '/api/v1/auth/2fa', { token: t.accessToken })).body.data).toEqual({ enabled: true, recoveryCodesLeft: 9 });
  });

  it('new recovery codes replace the old ones (needs a code)', async () => {
    expect((await api('POST', '/api/v1/auth/2fa/recovery-codes', { token: t.accessToken, body: { code: '000000' } })).status).toBe(400);
    const res = await api('POST', '/api/v1/auth/2fa/recovery-codes', { token: t.accessToken, body: { code: recoveryCodes[1] } });
    expect(res.status).toBe(200);
    const fresh: string[] = res.body.data.recoveryCodes;
    expect(fresh).toHaveLength(10);
    const a = await login(t);
    expect((await second(a.body.data.mfaToken, recoveryCodes[2])).status).toBe(401);
    recoveryCodes = fresh;
  });

  it('turning it off needs a code, emails a notice, and a password signs in again', async () => {
    expect((await api('POST', '/api/v1/auth/2fa/disable', { token: t.accessToken, body: { code: '000000' } })).status).toBe(400);
    const off = await api('POST', '/api/v1/auth/2fa/disable', { token: t.accessToken, body: { code: recoveryCodes[0] } });
    expect(off.status).toBe(200);
    const [row] = await pgQuery(`SELECT totp_secret_enc, totp_enabled_at FROM users WHERE id = $1`, [t.userId]);
    expect(row).toEqual({ totp_secret_enc: null, totp_enabled_at: null });
    expect(await pgQuery(`SELECT 1 FROM mfa_recovery_codes WHERE user_id = $1`, [t.userId])).toHaveLength(0);
    const [mail] = await pgQuery(`SELECT payload FROM outbox WHERE topic = 'email.send' AND payload->>'to' = $1 ORDER BY id DESC LIMIT 1`, [
      t.email,
    ]);
    expect(mail.payload.subject).toBe('Two-factor sign-in was turned off for your ApexMonitor account');
    expect((await login(t)).body.data.accessToken).toEqual(expect.any(String));
    expect((await api('POST', '/api/v1/auth/2fa/disable', { token: t.accessToken, body: { code: '123456' } })).status).toBe(409);
  });

  it('a setup that was never confirmed expires', async () => {
    await api('POST', '/api/v1/auth/2fa/setup', { token: t.accessToken });
    const redis = await redisClient();
    await redis.del(`mfa:setup:${t.userId}`);
    const res = await api('POST', '/api/v1/auth/2fa/enable', { token: t.accessToken, body: { code: '123456' } });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/expired/);
  });
});
