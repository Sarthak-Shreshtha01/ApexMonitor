import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { appWith, FakeRedis } from '../../helpers/fakes';

const redis = new FakeRedis();
vi.mock('@infrastructure/redis', () => ({ getRedis: () => redis }));
vi.mock('@infrastructure/db/postgres', () => ({ getPg: () => ({ query: vi.fn(async () => ({ rows: [] })) }) }));

/** In-memory user_sessions with the repository's semantics. */
type Row = {
  id: string;
  user_id: string;
  user_agent: string | null;
  created_at: Date;
  last_used_at: Date;
  expires_at: Date;
  revoked_at: Date | null;
};
const rows = new Map<string, Row>();
const live = (r: Row) => !r.revoked_at && r.expires_at.getTime() > Date.now();
const sessionRepo = {
  create: vi.fn(async (s: { id: string; userId: string; userAgent: string | null; expiresAt: Date }) => {
    rows.set(s.id, {
      id: s.id,
      user_id: s.userId,
      user_agent: s.userAgent,
      created_at: new Date(),
      last_used_at: new Date(),
      expires_at: s.expiresAt,
      revoked_at: null,
    });
  }),
  findLive: vi.fn(async (id: string) => {
    const r = rows.get(id);
    return r && live(r) ? r : undefined;
  }),
  touch: vi.fn(async (id: string, expiresAt: Date) => {
    const r = rows.get(id)!;
    r.last_used_at = new Date();
    r.expires_at = expiresAt;
  }),
  listLive: vi.fn(async (userId: string) => [...rows.values()].filter((r) => r.user_id === userId && live(r))),
  revoke: vi.fn(async (userId: string, which: { only?: string; except?: string } = {}) => {
    const ended: string[] = [];
    for (const r of rows.values()) {
      if (r.user_id !== userId || r.revoked_at) continue;
      if (which.only && r.id !== which.only) continue;
      if (which.except && r.id === which.except) continue;
      r.revoked_at = new Date();
      ended.push(r.id);
    }
    return ended;
  }),
};
vi.mock('@modules/auth/session.repository', () => ({
  SessionRepository: class {
    constructor() {
      return sessionRepo;
    }
  },
}));
const users = new Map<string, { id: string; email: string; password_changed_at: Date | null }>();
vi.mock('@modules/users/user.repository', () => ({
  UserRepository: class {
    findByEmail = async (email: string) => [...users.values()].find((u) => u.email === email);
  },
}));

const { SessionService, describeDevice, REVOKED_MARKER_SECONDS } = await import('@modules/auth/session.service');
const { signAccessToken, signToken, verifyAccessToken, verifyRefreshToken } = await import('@shared/auth/tokens');
const { requireAuth } = await import('@shared/middleware/require-auth');

const ADA = { id: 'usr_ada', email: 'ada@x.test' };
const BOB = { id: 'usr_bob', email: 'bob@x.test' };
const CHROME_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const SAFARI_IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

beforeEach(() => {
  rows.clear();
  redis.store.clear();
  users.clear();
  users.set(ADA.id, { ...ADA, password_changed_at: null });
  users.set(BOB.id, { ...BOB, password_changed_at: null });
});

describe('SessionService', () => {
  const sessions = new SessionService();

  it('opening a session records it and puts its id in both tokens', async () => {
    const s = await sessions.open(ADA, CHROME_MAC);
    expect(s.sessionId).toMatch(/^ses_[a-f0-9]{32}$/);
    expect(rows.get(s.sessionId)).toMatchObject({ user_id: ADA.id, user_agent: CHROME_MAC, revoked_at: null });
    expect(verifyRefreshToken(s.refreshToken)).toMatchObject({ id: ADA.id, sessionId: s.sessionId });
    expect(verifyAccessToken(s.accessToken)).toEqual({ id: ADA.id, email: ADA.email, sessionId: s.sessionId });
  });

  it('refresh needs a live session of the same user, and slides its expiry', async () => {
    const s = await sessions.open(ADA, null);
    rows.get(s.sessionId)!.expires_at = new Date(Date.now() + 1000);
    const r = await sessions.refresh(s.refreshToken);
    expect(r.user).toEqual(ADA);
    expect(verifyRefreshToken(r.refreshToken).sessionId).toBe(s.sessionId);
    expect(rows.get(s.sessionId)!.expires_at.getTime()).toBeGreaterThan(Date.now() + 29 * 86_400_000);

    await sessions.revoke(ADA.id, s.sessionId);
    await expect(sessions.refresh(s.refreshToken)).rejects.toThrow('INVALID_REFRESH_TOKEN');
  });

  it('refresh refuses access tokens, garbage, session-less (pre-sessions) tokens and a mismatched user', async () => {
    const s = await sessions.open(ADA, null);
    await expect(sessions.refresh(s.accessToken)).rejects.toThrow('INVALID_REFRESH_TOKEN');
    await expect(sessions.refresh('garbage')).rejects.toThrow('INVALID_REFRESH_TOKEN');
    await expect(sessions.refresh(signToken('refresh', { sub: ADA.id, email: ADA.email }))).rejects.toThrow('INVALID_REFRESH_TOKEN');
    // Bob's token naming Ada's session.
    await expect(sessions.refresh(signToken('refresh', { sub: BOB.id, email: BOB.email, sid: s.sessionId }))).rejects.toThrow(
      'INVALID_REFRESH_TOKEN',
    );
    users.delete(ADA.id);
    await expect(sessions.refresh(s.refreshToken)).rejects.toThrow('INVALID_REFRESH_TOKEN');
  });

  it('refresh refuses a token issued before a password change', async () => {
    const s = await sessions.open(ADA, null);
    users.get(ADA.id)!.password_changed_at = new Date(Date.now() + 5000);
    await expect(sessions.refresh(s.refreshToken)).rejects.toThrow('INVALID_REFRESH_TOKEN');
  });

  it('lists only live sessions of the user and marks the current one', async () => {
    const a = await sessions.open(ADA, CHROME_MAC);
    const b = await sessions.open(ADA, SAFARI_IPHONE);
    await sessions.open(BOB, CHROME_MAC);
    const c = await sessions.open(ADA, null);
    await sessions.revoke(ADA.id, c.sessionId);
    const list = await sessions.list(ADA.id, b.sessionId);
    expect(list.map((x) => [x.id, x.device, x.current])).toEqual([
      [a.sessionId, 'Chrome on macOS', false],
      [b.sessionId, 'Safari on iOS', true],
    ]);
  });

  it("revoking someone else's or an ended session is SESSION_NOT_FOUND", async () => {
    const bob = await sessions.open(BOB, null);
    await expect(sessions.revoke(ADA.id, bob.sessionId)).rejects.toThrow('SESSION_NOT_FOUND');
    expect(rows.get(bob.sessionId)!.revoked_at).toBeNull();
    await sessions.revoke(BOB.id, bob.sessionId);
    await expect(sessions.revoke(BOB.id, bob.sessionId)).rejects.toThrow('SESSION_NOT_FOUND');
  });

  it('sign out everywhere else keeps the current session; revokeAll ends every one', async () => {
    const a = await sessions.open(ADA, null);
    const b = await sessions.open(ADA, null);
    const c = await sessions.open(ADA, null);
    const bob = await sessions.open(BOB, null);
    expect(await sessions.revokeOthers(ADA.id, b.sessionId)).toBe(2);
    expect((await sessions.list(ADA.id, b.sessionId)).map((x) => x.id)).toEqual([b.sessionId]);
    expect(await SessionService.isRevoked(a.sessionId)).toBe(true);
    expect(await SessionService.isRevoked(c.sessionId)).toBe(true);
    expect(await SessionService.isRevoked(b.sessionId)).toBe(false);
    expect(redis.ttl.get(`session:revoked:${a.sessionId}`)).toBe(REVOKED_MARKER_SECONDS);
    expect(await sessions.revokeAll(ADA.id)).toBe(1);
    expect(await sessions.list(ADA.id, undefined)).toEqual([]);
    expect(await SessionService.isRevoked(bob.sessionId)).toBe(false);
  });

  it('sign out ends the session of the refresh token, and ignores missing or invalid tokens', async () => {
    const s = await sessions.open(ADA, null);
    await sessions.endByRefreshToken(undefined);
    await sessions.endByRefreshToken('garbage');
    await sessions.endByRefreshToken(signToken('refresh', { sub: ADA.id, email: ADA.email }));
    expect(rows.get(s.sessionId)!.revoked_at).toBeNull();
    await sessions.endByRefreshToken(s.refreshToken);
    expect(rows.get(s.sessionId)!.revoked_at).not.toBeNull();
    await expect(sessions.refresh(s.refreshToken)).rejects.toThrow('INVALID_REFRESH_TOKEN');
  });
});

describe('describeDevice', () => {
  it.each([
    [CHROME_MAC, 'Chrome on macOS'],
    [SAFARI_IPHONE, 'Safari on iOS'],
    [
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0',
      'Edge on Windows',
    ],
    ['Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0', 'Firefox on Linux'],
    ['Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36', 'Chrome on Android'],
    ['curl/8.7.1', 'API client'],
    ['', 'Unknown device'],
    [null, 'Unknown device'],
  ])('%s → %s', (ua, expected) => {
    expect(describeDevice(ua)).toBe(expected);
  });
});

describe('requireAuth and ended sessions', () => {
  const app = appWith((a) => a.get('/me', requireAuth, (req, res) => res.json({ user: req.user })));

  it("an ended session's access token is refused at once; tokens without a session still work", async () => {
    const sessions = new SessionService();
    const s = await sessions.open(ADA, null);
    const ok = await request(await app)
      .get('/me')
      .set('authorization', `Bearer ${s.accessToken}`);
    expect([ok.status, ok.body.user.sessionId]).toEqual([200, s.sessionId]);

    await sessions.revoke(ADA.id, s.sessionId);
    const ended = await request(await app)
      .get('/me')
      .set('authorization', `Bearer ${s.accessToken}`);
    expect([ended.status, ended.body.message]).toEqual([401, 'This session has been signed out']);

    const legacy = await request(await app)
      .get('/me')
      .set('authorization', `Bearer ${signAccessToken(ADA)}`);
    expect(legacy.status).toBe(200);
  });

  it('lets a valid token through when Redis is down rather than locking everyone out', async () => {
    const s = await new SessionService().open(ADA, null);
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    redis.exists.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    const res = await request(await app)
      .get('/me')
      .set('authorization', `Bearer ${s.accessToken}`);
    expect(res.status).toBe(200);
    spy.mockRestore();
  });
});
