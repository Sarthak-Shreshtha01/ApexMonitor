import { afterEach, describe, expect, it, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import { FakePg, FakeRedis } from '../../helpers/fakes';

const redis = new FakeRedis();
vi.mock('@infrastructure/redis', () => ({ getRedis: () => redis }));
let pg = new FakePg();
vi.mock('@infrastructure/db/postgres', () => ({ getPg: () => pg }));

const { accountMail, AccountService, hashAccountToken, newAccountToken } = await import('@modules/auth/account.service');
const { disabledTransport, logTransport, setMailTransport, transportFor } = await import('@shared/net/mailer');
const { PermanentDeliveryError } = await import('@shared/outbox/outbox');
const { defaultOutboxHandlers } = await import('@workers/outbox.relay');
const { authRateLimit, AUTH_IP_MULTIPLIER } = await import('@shared/middleware/auth-rate-limit');
const { ForgotPasswordDto, ResetPasswordDto } = await import('@modules/auth/dto/account.dto');
const { config } = await import('@config');
const { AccountRepository } = await import('@modules/auth/account.repository');
const { AccountController } = await import('@modules/auth/account.controller');

const user = { id: 'usr_1', email: 'ada@example.test', name: 'Ada Lovelace', email_verified_at: null, password_changed_at: null };

function fakeRepo(overrides: Record<string, unknown> = {}) {
  return {
    findUserByEmail: vi.fn(async (email: string) => (email === user.email ? user : undefined)),
    findUserById: vi.fn(async (id: string) => (id === user.id ? user : undefined)),
    issue: vi.fn(async () => true),
    peek: vi.fn(async () => undefined),
    resetPassword: vi.fn(async () => null),
    verifyEmail: vi.fn(async () => null),
    ...overrides,
  };
}

describe('account tokens and emails', () => {
  it('tokens are 32 random bytes in base64url and only their SHA-256 is kept', () => {
    const a = newAccountToken();
    const b = newAccountToken();
    expect(a.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a.token).not.toBe(b.token);
    expect(a.hash).toBe(hashAccountToken(a.token));
    expect(a.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(a.hash).not.toContain(a.token);
  });

  it('the reset email links to the dashboard reset page and says how long it lasts', () => {
    const mail = accountMail('password_reset', user.email, user.name, 'tok123', 'https://app.example.test/');
    expect(mail).toMatchObject({ to: user.email, subject: 'Reset your ApexMonitor password' });
    expect(mail.text).toContain('https://app.example.test/reset-password?token=tok123');
    expect(mail.text).toContain('Hi Ada Lovelace,');
    expect(mail.text).toContain('60 minutes');
  });

  it('the verification email links to the verify page', () => {
    const mail = accountMail('email_verification', user.email, '  ', 'tok456', 'https://app.example.test');
    expect(mail.subject).toBe('Confirm your email for ApexMonitor');
    expect(mail.text).toContain('https://app.example.test/verify-email?token=tok456');
    expect(mail.text).toContain('Hi there,');
  });
});

describe('AccountService', () => {
  it('forgot-password for an unknown email issues nothing and does not fail', async () => {
    const repo = fakeRepo();
    await new AccountService(repo as never).requestPasswordReset('nobody@example.test');
    expect(repo.issue).not.toHaveBeenCalled();
  });

  it('forgot-password for an account stores a hash and queues an email carrying the matching token', async () => {
    const repo = fakeRepo();
    await new AccountService(repo as never).requestPasswordReset(` ${user.email} `);
    expect(repo.issue).toHaveBeenCalledTimes(1);
    const [input] = repo.issue.mock.calls[0] as unknown as [{ tokenHash: string; purpose: string; mail: { text: string; to: string } }];
    expect(input.purpose).toBe('password_reset');
    expect(input.mail.to).toBe(user.email);
    const token = /token=([A-Za-z0-9_-]+)/.exec(input.mail.text)![1];
    expect(hashAccountToken(token)).toBe(input.tokenHash);
  });

  it('a bad reset or verification link is INVALID_ACCOUNT_TOKEN', async () => {
    const service = new AccountService(fakeRepo() as never);
    await expect(service.resetPassword('x'.repeat(43), 'new-password-1')).rejects.toThrow('INVALID_ACCOUNT_TOKEN');
    await expect(service.verifyEmail('x'.repeat(43))).rejects.toThrow('INVALID_ACCOUNT_TOKEN');
  });

  it('reset hashes the new password with argon2 and looks the link up by hash', async () => {
    const repo = fakeRepo({ resetPassword: vi.fn(async () => ({ userId: user.id })) });
    await expect(new AccountService(repo as never).resetPassword('the-token', 'new-password-1')).resolves.toEqual({ userId: user.id });
    const [hash, passwordHash] = repo.resetPassword.mock.calls[0] as unknown as [string, string];
    expect(hash).toBe(hashAccountToken('the-token'));
    expect(passwordHash).toMatch(/^\$argon2id\$/);
  });

  it('isResetTokenValid reflects whether the link is open', async () => {
    const open = new AccountService(fakeRepo({ peek: vi.fn(async () => ({ user_id: user.id, email: user.email })) }) as never);
    expect(await open.isResetTokenValid('t')).toBe(true);
    expect(await new AccountService(fakeRepo() as never).isResetTokenValid('t')).toBe(false);
  });

  it('sendVerification skips verified users and reports throttling', async () => {
    const verified = fakeRepo({ findUserById: vi.fn(async () => ({ ...user, email_verified_at: new Date() })) });
    expect(await new AccountService(verified as never).sendVerification(user.id)).toEqual({ alreadyVerified: true, sent: false });
    expect(verified.issue).not.toHaveBeenCalled();

    const throttled = fakeRepo({ issue: vi.fn(async () => false) });
    expect(await new AccountService(throttled as never).sendVerification(user.id)).toEqual({ alreadyVerified: false, sent: false });

    await expect(new AccountService(fakeRepo() as never).sendVerification('usr_missing')).rejects.toThrow('USER_NOT_FOUND');
  });
});

describe('mailer', () => {
  it('picks SMTP when configured, the log in development, and refuses in production', () => {
    expect(transportFor({ SMTP_URL: 'smtp://u:p@127.0.0.1:2525', MAIL_FROM: 'a@b.c', NODE_ENV: 'production' }).kind).toBe('smtp');
    expect(transportFor({ MAIL_FROM: 'a@b.c', NODE_ENV: 'development' }).kind).toBe('log');
    expect(transportFor({ MAIL_FROM: 'a@b.c', NODE_ENV: 'production' }).kind).toBe('disabled');
  });

  it('the log transport prints the whole email; the disabled one fails permanently without the body', async () => {
    const lines: string[] = [];
    await logTransport((l) => lines.push(l)).send({ to: 'a@b.c', subject: 'S', text: 'link: https://x/?token=abc' });
    expect(lines[0]).toContain('To: a@b.c');
    expect(lines[0]).toContain('token=abc');

    const failure = disabledTransport()
      .send({ to: 'a@b.c', subject: 'S', text: 'token=secret' })
      .catch((e) => e);
    const error = await failure;
    expect(error).toBeInstanceOf(PermanentDeliveryError);
    expect(error.message).not.toContain('secret');
  });

  it('the outbox email.send handler hands the payload to the transport', async () => {
    const send = vi.fn(async () => undefined);
    setMailTransport({ kind: 'log', send });
    try {
      const payload = { to: 'a@b.c', subject: 'S', text: 'T' };
      await defaultOutboxHandlers['email.send']({ id: 1, topic: 'email.send', projectId: null, payload, attempts: 1 });
      expect(send).toHaveBeenCalledWith(payload);
    } finally {
      setMailTransport(undefined);
    }
  });
});

describe('account DTOs', () => {
  it('validate email, token and the sign-up password rules', () => {
    expect(ForgotPasswordDto.safeParse({ email: ' a@b.co ' }).success).toBe(true);
    expect(ForgotPasswordDto.safeParse({ email: 'nope' }).success).toBe(false);
    expect(ResetPasswordDto.safeParse({ token: 'x'.repeat(43), password: 'short' }).success).toBe(false);
    expect(ResetPasswordDto.safeParse({ token: 'x', password: 'long-enough' }).success).toBe(false);
    expect(ResetPasswordDto.safeParse({ token: 'x'.repeat(43), password: 'long-enough' }).success).toBe(true);
  });
});

describe('authRateLimit', () => {
  const app = express();
  app.use(express.json());
  app.post('/login', authRateLimit('login'), (_req, res) => void res.status(204).end());

  beforeEach(() => {
    redis.store.clear();
    // Pin the clock mid-minute: the window slides in real time, and a loop of requests that
    // crosses a minute boundary on a slow runner would see the old minute weigh a little less.
    vi.spyOn(Date, 'now').mockReturnValue(Date.UTC(2026, 11, 15, 10, 0, 30));
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('allows AUTH_RATE_LIMIT_RPM attempts per email a minute, then 429 with Retry-After', async () => {
    const limit = config.AUTH_RATE_LIMIT_RPM;
    for (let i = 0; i < limit; i += 1) {
      expect((await request(app).post('/login').send({ email: 'Victim@Example.test' })).status).toBe(204);
    }
    const refused = await request(app).post('/login').send({ email: 'victim@example.test ' });
    expect(refused.status).toBe(429);
    expect(refused.body.error).toBe('RATE_LIMIT_EXCEEDED');
    expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
    // another address from the same client is still fine
    expect((await request(app).post('/login').send({ email: 'other@example.test' })).status).toBe(204);
  });

  it('caps one client IP across many emails', async () => {
    const cap = config.AUTH_RATE_LIMIT_RPM * AUTH_IP_MULTIPLIER;
    for (let i = 0; i < cap; i += 1)
      await request(app)
        .post('/login')
        .send({ email: `u${i}@example.test` });
    expect((await request(app).post('/login').send({ email: 'fresh@example.test' })).status).toBe(429);
  });

  it('lets requests through when Redis fails', async () => {
    redis.eval.mockRejectedValueOnce(new Error('down'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect((await request(app).post('/login').send({ email: 'a@b.co' })).status).toBe(204);
    warn.mockRestore();
  });
});

describe('AccountRepository (SQL shape)', () => {
  beforeEach(() => {
    pg = new FakePg();
  });
  const sqls = () => pg.calls.map((c) => c.sql.replace(/\s+/g, ' ').trim());
  const mail = { to: 'a@b.co', subject: 'S', text: 'T' };
  const input = { userId: 'usr_1', email: 'a@b.co', purpose: 'password_reset' as const, tokenHash: 'h'.repeat(64), mail };

  it('findUserByEmail prefers the exact address, falls back to a unique case-insensitive match', async () => {
    pg.respond([
      { id: 'usr_exact', email: 'A@b.co' },
      { id: 'usr_other', email: 'a@b.co' },
    ]);
    expect((await new AccountRepository().findUserByEmail('A@b.co'))?.id).toBe('usr_exact');
    pg.respond([{ id: 'usr_1', email: 'a@b.co' }]);
    expect((await new AccountRepository().findUserByEmail('A@B.CO'))?.id).toBe('usr_1');
    pg.respond([
      { id: 'usr_1', email: 'a@b.co' },
      { id: 'usr_2', email: 'A@B.co' },
    ]);
    expect(await new AccountRepository().findUserByEmail('a@B.co')).toBeUndefined(); // ambiguous
    pg.respond([{ id: 'usr_1' }]);
    expect((await new AccountRepository().findUserById('usr_1'))?.id).toBe('usr_1');
  });

  it('issue: retires open links, stores the hash and queues the email in one transaction', async () => {
    pg.respond([{ last_minute: '0', last_hour: '2' }], /COUNT/);
    expect(await new AccountRepository().issue(input)).toBe(true);
    const run = sqls();
    expect(run[0]).toBe('BEGIN');
    expect(run.some((q) => q.startsWith('UPDATE account_tokens SET used_at'))).toBe(true);
    expect(run.some((q) => q.startsWith('INSERT INTO account_tokens'))).toBe(true);
    expect(run.some((q) => q.startsWith("INSERT INTO outbox (topic, project_id, payload) VALUES ('email.send'"))).toBe(true);
    expect(run.at(-1)).toBe('COMMIT');
    const outbox = pg.calls.find((c) => c.sql.includes('INSERT INTO outbox'))!;
    expect(JSON.parse(String(outbox.params[0]))).toEqual(mail);
  });

  it('issue is throttled: one email a minute and five an hour per user and purpose', async () => {
    pg.respond([{ last_minute: '1', last_hour: '1' }], /COUNT/);
    expect(await new AccountRepository().issue(input)).toBe(false);
    pg.respond([{ last_minute: '0', last_hour: '5' }], /COUNT/);
    expect(await new AccountRepository().issue(input)).toBe(false);
    expect(sqls().some((q) => q.includes('INSERT'))).toBe(false);
  });

  it('issue joins a caller transaction when given a client (sign-up)', async () => {
    pg.respond([{ last_minute: '0', last_hour: '0' }], /COUNT/);
    expect(await new AccountRepository().issue(input, { query: pg.query } as never)).toBe(true);
    expect(sqls()).not.toContain('BEGIN');
  });

  it('a failing statement rolls the transaction back', async () => {
    pg.query.mockRejectedValueOnce(new Error('boom')); // the first statement (BEGIN) fails
    await expect(new AccountRepository().issue(input)).rejects.toThrow('boom');
    expect(sqls()).toContain('ROLLBACK');
  });

  it('resetPassword: unknown link → null; a used link updates the user and retires the other links', async () => {
    expect(await new AccountRepository().resetPassword('h', 'hash')).toBeNull();
    expect(sqls().at(-1)).toBe('COMMIT');

    pg = new FakePg();
    pg.respond([{ user_id: 'usr_1', email: 'a@b.co' }], /RETURNING user_id/);
    expect(await new AccountRepository().resetPassword('h', '$argon2id$x')).toEqual({ userId: 'usr_1' });
    const update = pg.calls.find((c) => c.sql.includes('UPDATE users'))!;
    expect(update.params).toEqual(['usr_1', '$argon2id$x', 'a@b.co']);
    expect(update.sql).toContain('password_changed_at = NOW()');
  });

  it('peek and verifyEmail: verifies only while the email is unchanged', async () => {
    pg.respond([{ user_id: 'usr_1', email: 'a@b.co' }]);
    expect(await new AccountRepository().peek('password_reset', 'h')).toEqual({ user_id: 'usr_1', email: 'a@b.co' });

    expect(await new AccountRepository().verifyEmail('h')).toBeNull(); // no such link

    pg = new FakePg();
    pg.respond([{ user_id: 'usr_1', email: 'old@b.co' }], /RETURNING user_id/);
    expect(await new AccountRepository().verifyEmail('h')).toBeNull(); // email changed since: rolled back
    expect(sqls()).toContain('ROLLBACK');

    pg = new FakePg();
    pg.respond([{ user_id: 'usr_1', email: 'a@b.co' }], /RETURNING user_id/).respond([{ id: 'usr_1' }], /RETURNING id/);
    expect(await new AccountRepository().verifyEmail('h')).toEqual({ userId: 'usr_1' });
  });
});

describe('AccountController', () => {
  const service = {
    requestPasswordReset: vi.fn(async () => undefined),
    isResetTokenValid: vi.fn(async () => true),
    resetPassword: vi.fn(async () => ({ userId: 'usr_1' })),
    verifyEmail: vi.fn(async () => ({ userId: 'usr_1' })),
    sendVerification: vi.fn(async () => ({ alreadyVerified: false, sent: true })),
  };
  const controller = new AccountController(service as never);
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as unknown as { user: { id: string } }).user = { id: 'usr_1' };
    next();
  });
  app.post('/forgot', controller.forgotPassword);
  app.post('/check', controller.checkResetToken);
  app.post('/reset', controller.resetPassword);
  app.post('/verify', controller.verifyEmail);
  app.post('/send', controller.sendVerification);
  const token = 't'.repeat(43);

  it('maps each endpoint to the service with the right status', async () => {
    const forgot = await request(app).post('/forgot').send({ email: ' a@b.co ' });
    expect(forgot.status).toBe(202);
    expect(service.requestPasswordReset).toHaveBeenCalledWith('a@b.co');

    expect((await request(app).post('/check').send({ token })).body.data).toEqual({ valid: true });

    const reset = await request(app).post('/reset').send({ token, password: 'long-enough-1' });
    expect(reset.status).toBe(200);
    expect(reset.headers['set-cookie']?.join(';')).toMatch(/refresh_token=;/);
    expect(service.resetPassword).toHaveBeenCalledWith(token, 'long-enough-1');

    expect((await request(app).post('/verify').send({ token })).body.data).toEqual({ verified: true });
    const sent = await request(app).post('/send');
    expect(sent.status).toBe(202);
    expect(service.sendVerification).toHaveBeenCalledWith('usr_1');
  });
});
