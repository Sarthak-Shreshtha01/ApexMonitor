import { MfaService } from '@modules/auth/mfa.service';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import argon2 from 'argon2';
import { config } from '@config';
import { FakeRedis, PROJECT_A } from '../../helpers/fakes';

const redis = new FakeRedis();
vi.mock('@infrastructure/redis', () => ({ getRedis: () => redis }));
vi.mock('@infrastructure/db/postgres', () => ({ getPg: () => ({ query: vi.fn(async () => ({ rows: [] })) }) }));

const authRepo = {
  findKeyCandidates: vi.fn(),
  backfillKeyLookup: vi.fn(async () => undefined),
  updateLastUsed: vi.fn(),
  insertKey: vi.fn(),
  findRumKeyCandidates: vi.fn(),
  insertRumKey: vi.fn(),
  updateRumLastUsed: vi.fn(),
  getProjectMember: vi.fn(),
};
vi.mock('@modules/auth/auth.repository', () => ({
  AuthRepository: class {
    constructor() {
      return authRepo;
    }
  },
}));

const userRepo = {
  findByEmail: vi.fn(),
  findById: vi.fn(),
  createUserWithDefaultProject: vi.fn(),
  listProjectsByUserId: vi.fn(),
  createProjectForUser: vi.fn(),
  updateProfile: vi.fn(),
  listProjectMembers: vi.fn(),
  addProjectMember: vi.fn(),
  getProjectMember: vi.fn(),
  updateMemberRole: vi.fn(async (_p: string, user: string, role: string) => ({ user_id: user, role })),
  removeMember: vi.fn(async () => true),
  changeBillingOwner: vi.fn(async () => true),
};
vi.mock('@modules/users/user.repository', () => ({
  UserRepository: class {
    constructor() {
      return userRepo;
    }
  },
}));

const { AuthService } = await import('@modules/auth/auth.service');
const { cacheValidatedKey, digestKey, evictRevokedKey, keyCacheNames } = await import('@modules/auth/key-cache');
const { keyLookupHash } = await import('@modules/auth/key-material');
const { UserService } = await import('@modules/users/user.service');
const { signAccessToken, verifyAccessToken } = await import('@shared/auth/tokens');

const fastHash = (v: string) =>
  argon2.hash(v + config.ARGON2_PEPPER, { type: argon2.argon2id, memoryCost: 1024, timeCost: 2, parallelism: 1 });
const projRecord = (id: string, role: string) => ({
  id,
  name: id,
  owner_user_id: 'usr_o',
  role,
  plan: 'free',
  rate_limit_rpm: 60000,
  log_retention_days: 90,
  created_at: 'c',
  updated_at: 'u',
});

beforeEach(() => {
  redis.store.clear();
  Object.values(authRepo).forEach((f) => f.mockReset());
  Object.values(userRepo).forEach((f) => f.mockReset());
});

describe('AuthService.validateApiKey', () => {
  const service = new AuthService();
  const cacheName = (key: string) => keyCacheNames('api', 0, digestKey(key)).cache;

  it('returns the cached project without touching the database', async () => {
    redis.store.set(cacheName('pk_live_abc'), JSON.stringify({ projectId: PROJECT_A }));
    await expect(service.validateApiKey('pk_live_abc')).resolves.toBe(PROJECT_A);
    expect(authRepo.findKeyCandidates).not.toHaveBeenCalled();
  });

  it('verifies against the stored argon2 hash, caches for 5 minutes and touches last_used', async () => {
    const key = 'pk_live_XYZ123456789';
    authRepo.findKeyCandidates.mockResolvedValue([{ id: 7, project_id: PROJECT_A, key_hash: await fastHash(key) }]);
    await expect(service.validateApiKey(key)).resolves.toBe(PROJECT_A);
    expect(authRepo.findKeyCandidates).toHaveBeenCalledWith(keyLookupHash(key), key.substring(0, 10));
    expect(redis.ttl.get(cacheName(key))).toBe(300);
    expect(redis.store.get('api_key:ref:7')).toBe(digestKey(key));
    expect(authRepo.updateLastUsed).toHaveBeenCalledWith(7);
    // second call is served from the cache
    await expect(service.validateApiKey(key)).resolves.toBe(PROJECT_A);
    expect(authRepo.findKeyCandidates).toHaveBeenCalledTimes(1);
  });

  it('rejects unknown prefixes and wrong keys with the same prefix', async () => {
    authRepo.findKeyCandidates.mockResolvedValueOnce([]);
    await expect(service.validateApiKey('pk_live_nope')).rejects.toThrow('UNAUTHORIZED');
    authRepo.findKeyCandidates.mockResolvedValueOnce([{ id: 1, project_id: PROJECT_A, key_hash: await fastHash('pk_live_REAL') }]);
    await expect(service.validateApiKey('pk_live_FAKE')).rejects.toThrow('UNAUTHORIZED');
    expect(redis.store.size).toBe(0);
  });

  it('a key hashed without the pepper is rejected', async () => {
    const key = 'pk_live_nopepper';
    authRepo.findKeyCandidates.mockResolvedValue([{ id: 1, project_id: PROJECT_A, key_hash: await argon2.hash(key) }]);
    await expect(service.validateApiKey(key)).rejects.toThrow('UNAUTHORIZED');
  });

  it('the raw secret is not used as a Redis key name or value (KI-5)', async () => {
    const key = 'pk_live_SECRET123';
    authRepo.findKeyCandidates.mockResolvedValue([{ id: 1, project_id: PROJECT_A, key_hash: await fastHash(key) }]);
    await service.validateApiKey(key);
    expect(redis.store.size).toBeGreaterThan(0);
    expect([...redis.store.entries()].flat().some((v) => v.includes(key))).toBe(false);
  });

  it('stops working as soon as the key is evicted after revocation (KI-5)', async () => {
    const key = 'pk_live_REVOKE_ME_1';
    authRepo.findKeyCandidates.mockResolvedValue([{ id: 9, project_id: PROJECT_A, key_hash: await fastHash(key) }]);
    await service.validateApiKey(key);
    authRepo.findKeyCandidates.mockResolvedValue([]); // revoked rows are no longer found
    await evictRevokedKey(redis as never, 'api', 9);
    await expect(service.validateApiKey(key)).rejects.toThrow('UNAUTHORIZED');
    expect(redis.store.has(cacheName(key))).toBe(false);
  });

  it('a validation racing a revoke does not re-cache the revoked key (KI-5)', async () => {
    const key = 'pk_live_RACE_REVOKE';
    // The DB read happens before the revoke commits, so the row still looks valid...
    authRepo.findKeyCandidates.mockImplementation(async () => {
      const row = { id: 11, project_id: PROJECT_A, key_hash: await fastHash(key) };
      await evictRevokedKey(redis as never, 'api', 11); // ...and the revoke finishes before we cache
      return [row];
    });
    await expect(service.validateApiKey(key)).rejects.toThrow('UNAUTHORIZED');
    expect(redis.store.has(cacheName(key))).toBe(false);
  });

  it('treats an unreadable cache entry as a miss', async () => {
    const key = 'pk_live_GARBLED_123';
    redis.store.set(cacheName(key), 'not-json');
    authRepo.findKeyCandidates.mockResolvedValue([{ id: 3, project_id: PROJECT_A, key_hash: await fastHash(key) }]);
    await expect(service.validateApiKey(key)).resolves.toBe(PROJECT_A);
    expect(authRepo.findKeyCandidates).toHaveBeenCalledTimes(1);
  });
});

describe('key lookup with shared prefixes (KI-26)', () => {
  const service = new AuthService();

  it('finds the right key when several active keys share its 10-char prefix', async () => {
    const mine = 'pk_live_AB_mine_0000000000';
    const other = 'pk_live_AB_other_000000000';
    expect(mine.substring(0, 10)).toBe(other.substring(0, 10));
    authRepo.findKeyCandidates.mockResolvedValue([
      { id: 1, project_id: 'proj_other', key_hash: await fastHash(other), key_lookup: null },
      { id: 2, project_id: PROJECT_A, key_hash: await fastHash(mine), key_lookup: null },
    ]);
    await expect(service.validateApiKey(mine)).resolves.toBe(PROJECT_A);
  });

  it('fills in the lookup hash of a legacy key after it verifies, and only then', async () => {
    const key = 'pk_live_LEGACY_000000000';
    authRepo.findKeyCandidates.mockResolvedValue([
      { id: 4, project_id: 'proj_other', key_hash: await fastHash('pk_live_LEGACY_other'), key_lookup: null },
      { id: 5, project_id: PROJECT_A, key_hash: await fastHash(key), key_lookup: null },
    ]);
    await service.validateApiKey(key);
    expect(authRepo.backfillKeyLookup).toHaveBeenCalledTimes(1);
    expect(authRepo.backfillKeyLookup).toHaveBeenCalledWith('api_keys', 5, keyLookupHash(key));
  });

  it('does not backfill keys that already have a lookup hash', async () => {
    const key = 'pk_live_HASHED_00000000';
    authRepo.findKeyCandidates.mockResolvedValue([
      { id: 6, project_id: PROJECT_A, key_hash: await fastHash(key), key_lookup: keyLookupHash(key) },
    ]);
    await service.validateApiKey(key);
    expect(authRepo.backfillKeyLookup).not.toHaveBeenCalled();
  });

  it('RUM keys use the same lookup and backfill', async () => {
    const key = 'rum_SHARED_PREFIX_000000';
    authRepo.findRumKeyCandidates.mockResolvedValue([
      { id: 8, project_id: 'proj_other', key_hash: await fastHash('rum_SHARED_PREFIX_other'), key_lookup: null, allowed_origins: [] },
      { id: 9, project_id: PROJECT_A, key_hash: await fastHash(key), key_lookup: null, allowed_origins: [] },
    ]);
    await expect(service.validateRumWriteKey(key, '')).resolves.toBe(PROJECT_A);
    expect(authRepo.findRumKeyCandidates).toHaveBeenCalledWith(keyLookupHash(key), key.substring(0, 10));
    expect(authRepo.backfillKeyLookup).toHaveBeenCalledWith('rum_public_keys', 9, keyLookupHash(key));
  });

  it('lookup hashes are keyed (not a plain sha256 of the key)', async () => {
    const crypto = await import('node:crypto');
    const key = 'pk_live_anything';
    expect(keyLookupHash(key)).toMatch(/^[0-9a-f]{64}$/);
    expect(keyLookupHash(key)).not.toBe(crypto.createHash('sha256').update(key).digest('hex'));
    expect(keyLookupHash(key)).toBe(keyLookupHash(key));
  });
});

describe('key-cache eviction', () => {
  it('writes a tombstone, then deletes the ref and the cache entry', async () => {
    await cacheValidatedKey(redis as never, 'api', 'pk_live_EVICT', 4, { projectId: PROJECT_A });
    await evictRevokedKey(redis as never, 'api', 4);
    expect([...redis.store.keys()]).toEqual(['api_key:revoked:4']);
    expect(redis.ttl.get('api_key:revoked:4')).toBe(600);
  });

  it('is safe for keys that were never cached', async () => {
    await expect(evictRevokedKey(redis as never, 'rum', 99)).resolves.toBeUndefined();
    expect([...redis.store.keys()]).toEqual(['rum_key:revoked:99']);
  });
});

describe('AuthService.validateRumWriteKey', () => {
  const service = new AuthService();
  const key = 'rum_ABCDEFGHIJKLMNOP';

  it('allows listed origins case-insensitively and caches', async () => {
    authRepo.findRumKeyCandidates.mockResolvedValue([
      { id: 2, project_id: PROJECT_A, key_hash: await fastHash(key), allowed_origins: ['https://Shop.Example'] },
    ]);
    await expect(service.validateRumWriteKey(key, 'https://shop.example')).resolves.toBe(PROJECT_A);
    const cached = redis.store.get(keyCacheNames('rum', 0, digestKey(key)).cache)!;
    expect(JSON.parse(cached)).toEqual({ projectId: PROJECT_A, allowedOrigins: ['https://Shop.Example'] });
    expect(cached).not.toContain(key);
  });

  it('still enforces the origin allow-list on cache hits', async () => {
    authRepo.findRumKeyCandidates.mockResolvedValue([
      { id: 2, project_id: PROJECT_A, key_hash: await fastHash(key), allowed_origins: ['https://shop.example'] },
    ]);
    await expect(service.validateRumWriteKey(key, 'https://shop.example')).resolves.toBe(PROJECT_A);
    await expect(service.validateRumWriteKey(key, 'https://evil.example')).rejects.toThrow('ORIGIN_NOT_ALLOWED');
    expect(authRepo.findRumKeyCandidates).toHaveBeenCalledTimes(1);
  });

  it('rejects origins not in the allow-list', async () => {
    authRepo.findRumKeyCandidates.mockResolvedValue([
      { id: 2, project_id: PROJECT_A, key_hash: await fastHash(key), allowed_origins: ['https://shop.example'] },
    ]);
    await expect(service.validateRumWriteKey(key, 'https://evil.example')).rejects.toThrow('ORIGIN_NOT_ALLOWED');
  });

  it('accepts any origin when the allow-list is empty', async () => {
    authRepo.findRumKeyCandidates.mockResolvedValue([{ id: 2, project_id: PROJECT_A, key_hash: await fastHash(key), allowed_origins: [] }]);
    await expect(service.validateRumWriteKey(key, 'https://any.example')).resolves.toBe(PROJECT_A);
  });

  it('rejects unknown and wrong keys', async () => {
    authRepo.findRumKeyCandidates.mockResolvedValueOnce([]);
    await expect(service.validateRumWriteKey(key, '')).rejects.toThrow('UNAUTHORIZED');
    authRepo.findRumKeyCandidates.mockResolvedValueOnce([
      { id: 2, project_id: PROJECT_A, key_hash: await fastHash('rum_other'), allowed_origins: [] },
    ]);
    await expect(service.validateRumWriteKey(key, '')).rejects.toThrow('UNAUTHORIZED');
  });
});

describe('AuthService OAuth login codes (KI-4)', () => {
  const service = new AuthService();
  const signedIn = { user: { id: 'u', email: 'u@x.test' } };

  it('stores who signed in (never tokens) under a hashed random code for 60 seconds', async () => {
    const code = await service.createOAuthLoginCode({ ...signedIn, accessToken: 'access-1' } as never);
    expect(code).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const name = `oauth:login_code:${digestKey(code)}`;
    // Only whose sign-in it is; the session and its tokens start at the exchange.
    expect(JSON.parse(redis.store.get(name)!)).toEqual({ userId: 'u', email: 'u@x.test' });
    expect(redis.ttl.get(name)).toBe(60);
    expect([...redis.store.keys()].some((k) => k.includes(code))).toBe(false);
  });

  it('a code can be exchanged exactly once', async () => {
    const code = await service.createOAuthLoginCode(signedIn);
    await expect(service.exchangeOAuthLoginCode(code)).resolves.toEqual(signedIn);
    await expect(service.exchangeOAuthLoginCode(code)).rejects.toThrow('INVALID_OAUTH_CODE');
  });

  it('with two-factor on, the exchange gives a challenge instead of the tokens', async () => {
    const spy = vi.spyOn(MfaService.prototype, 'isEnabled').mockResolvedValue(true);
    const code = await service.createOAuthLoginCode(signedIn);
    const result = await service.exchangeOAuthLoginCode(code);
    expect(result).toEqual({ mfaRequired: true, mfaToken: expect.any(String) });
    expect(result).not.toHaveProperty('user');
    expect(spy).toHaveBeenCalledWith('u');
    spy.mockRestore();
  });

  it('unknown codes, and codes stored in the old token format, are rejected', async () => {
    await expect(service.exchangeOAuthLoginCode('z'.repeat(43))).rejects.toThrow('INVALID_OAUTH_CODE');
    const old = 'o'.repeat(43);
    redis.store.set(`oauth:login_code:${digestKey(old)}`, JSON.stringify({ accessToken: 'a', refreshToken: 'r', userId: 'u' }));
    await expect(service.exchangeOAuthLoginCode(old)).rejects.toThrow('INVALID_OAUTH_CODE');
  });
});

describe('AuthService OAuth', () => {
  const service = new AuthService();
  const original = { ...config };
  afterEach(() => {
    Object.assign(config, original);
    vi.unstubAllGlobals();
  });

  it('503-style error when providers are not configured', async () => {
    await expect(service.buildOAuthAuthorizationUrl('google', 'login')).rejects.toThrow('OAUTH_NOT_CONFIGURED');
    await expect(service.buildOAuthAuthorizationUrl('github', 'login')).rejects.toThrow('OAUTH_NOT_CONFIGURED');
    await expect(service.buildOAuthAuthorizationUrl('gitlab' as never, 'login')).rejects.toThrow('UNSUPPORTED_PROVIDER');
  });

  it('builds provider URLs with a signed oauth_state that is not an access token', async () => {
    Object.assign(config, {
      GOOGLE_CLIENT_ID: 'gid',
      GOOGLE_REDIRECT_URI: 'http://api/cb',
      GITHUB_CLIENT_ID: 'hid',
      GITHUB_REDIRECT_URI: 'http://api/gh',
    });
    const g = new URL(await service.buildOAuthAuthorizationUrl('google', 'register'));
    expect(g.origin).toBe('https://accounts.google.com');
    expect(g.searchParams.get('client_id')).toBe('gid');
    const state = g.searchParams.get('state')!;
    expect(() => verifyAccessToken(state)).toThrow();
    const h = new URL(await service.buildOAuthAuthorizationUrl('github', 'login'));
    expect(h.origin).toBe('https://github.com');
    expect(h.searchParams.get('scope')).toBe('read:user user:email');
  });

  it('rejects callbacks with invalid, cross-provider or access-token state', async () => {
    Object.assign(config, {
      GOOGLE_CLIENT_ID: 'gid',
      GOOGLE_CLIENT_SECRET: 's',
      GOOGLE_REDIRECT_URI: 'http://api/cb',
      GITHUB_CLIENT_ID: 'hid',
      GITHUB_REDIRECT_URI: 'http://api/gh',
    });
    await expect(service.handleOAuthCallback('google', 'code', 'garbage')).rejects.toThrow('INVALID_OAUTH_STATE');
    const githubState = new URL(await service.buildOAuthAuthorizationUrl('github', 'login')).searchParams.get('state')!;
    await expect(service.handleOAuthCallback('google', 'code', githubState)).rejects.toThrow('INVALID_OAUTH_STATE');
    const access = signAccessToken({ id: 'u', email: 'e@x' });
    await expect(service.handleOAuthCallback('google', 'code', access)).rejects.toThrow('INVALID_OAUTH_STATE');
  });

  it('completes the Google flow and logs in/registers the user', async () => {
    Object.assign(config, { GOOGLE_CLIENT_ID: 'gid', GOOGLE_CLIENT_SECRET: 's', GOOGLE_REDIRECT_URI: 'http://api/cb' });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ access_token: 'g-token' }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ email: 'g@example.test', name: 'G User' }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    userRepo.findByEmail.mockResolvedValue({ id: 'usr_g', email: 'g@example.test', name: 'G User' });
    const state = new URL(await service.buildOAuthAuthorizationUrl('google', 'login')).searchParams.get('state')!;
    const result = await service.handleOAuthCallback('google', 'the-code', state);
    expect(fetchMock.mock.calls[0][0]).toBe('https://oauth2.googleapis.com/token');
    expect(String(fetchMock.mock.calls[0][1].body)).toContain('code=the-code');
    expect(verifyAccessToken(result.accessToken)).toEqual({ id: 'usr_g', email: 'g@example.test' });
    // No refresh token until a session is recorded (SessionService.open in the controller).
    expect(result).not.toHaveProperty('refreshToken');
  });

  it('fails the Google flow when the provider exchange or profile fails', async () => {
    Object.assign(config, { GOOGLE_CLIENT_ID: 'gid', GOOGLE_CLIENT_SECRET: 's', GOOGLE_REDIRECT_URI: 'http://api/cb' });
    const state = () => service.buildOAuthAuthorizationUrl('google', 'login').then((u) => new URL(u).searchParams.get('state')!);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response('', { status: 400 })));
    await expect(service.handleOAuthCallback('google', 'c', await state())).rejects.toThrow('OAUTH_EXCHANGE_FAILED');
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(new Response(JSON.stringify({ access_token: 't' })))
        .mockResolvedValueOnce(new Response(JSON.stringify({ name: 'no email' }))),
    );
    await expect(service.handleOAuthCallback('google', 'c', await state())).rejects.toThrow('OAUTH_EMAIL_UNAVAILABLE');
  });

  it('completes the GitHub flow using the primary verified email', async () => {
    Object.assign(config, { GITHUB_CLIENT_ID: 'hid', GITHUB_CLIENT_SECRET: 's', GITHUB_REDIRECT_URI: 'http://api/gh' });
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(new Response(JSON.stringify({ access_token: 'h' })))
        .mockResolvedValueOnce(new Response(JSON.stringify({ login: 'octo' })))
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify([
              { email: 'unverified@x', primary: true, verified: false },
              { email: 'primary@x', primary: true, verified: true },
            ]),
          ),
        ),
    );
    userRepo.findByEmail.mockResolvedValueOnce(undefined).mockResolvedValueOnce({ id: 'usr_new', email: 'primary@x', name: 'octo' });
    const state = new URL(await service.buildOAuthAuthorizationUrl('github', 'register')).searchParams.get('state')!;
    const result = await service.handleOAuthCallback('github', 'c', state);
    expect(userRepo.createUserWithDefaultProject).toHaveBeenCalledWith(expect.objectContaining({ email: 'primary@x', name: 'octo' }));
    expect(result.user.id).toBe('usr_new');
  });
});

describe('UserService', () => {
  const service = new UserService();

  it('register rejects duplicate emails', async () => {
    userRepo.findByEmail.mockResolvedValue({ id: 'x' });
    await expect(service.register({ email: 'a@b.co', password: 'password1', name: 'Al' })).rejects.toThrow('EMAIL_IN_USE');
  });

  it('register creates a user with a default project and returns working tokens', async () => {
    userRepo.findByEmail.mockResolvedValue(undefined);
    const result = await service.register({ email: 'a@b.co', password: 'password1', name: 'Ada Lovelace' });
    const created = userRepo.createUserWithDefaultProject.mock.calls[0][0];
    expect(created.id).toMatch(/^usr_[0-9a-f]{32}$/);
    expect(created.defaultProjectId).toMatch(/^proj_[0-9a-f]{24}$/);
    expect(created.defaultProjectName).toBe("Ada's Project");
    expect(await argon2.verify(created.passwordHash, `password1${config.ARGON2_PEPPER}`)).toBe(true);
    expect(verifyAccessToken(result.accessToken).id).toBe(created.id);
    expect(result.token).toBe(result.accessToken);
  });

  it('login rejects unknown users and wrong passwords, accepts the right one', async () => {
    userRepo.findByEmail.mockResolvedValueOnce(undefined);
    await expect(service.login({ email: 'a@b.co', password: 'x' })).rejects.toThrow('INVALID_CREDENTIALS');
    const hash = await fastHash('right-password');
    userRepo.findByEmail.mockResolvedValue({ id: 'usr_1', email: 'a@b.co', name: 'A', password_hash: hash });
    await expect(service.login({ email: 'a@b.co', password: 'wrong' })).rejects.toThrow('INVALID_CREDENTIALS');
    await expect(service.login({ email: 'a@b.co', password: 'right-password' })).resolves.toMatchObject({ user: { id: 'usr_1' } });
  });

  it('profile read/update', async () => {
    userRepo.findById.mockResolvedValueOnce(undefined);
    await expect(service.getProfile('u')).rejects.toThrow('USER_NOT_FOUND');
    userRepo.findById.mockResolvedValueOnce({ id: 'u', email: 'e', name: 'n', company: null, created_at: 'c' });
    await expect(service.getProfile('u')).resolves.toMatchObject({ id: 'u', company: null, jobTitle: null, timezone: null });
    userRepo.findByEmail.mockResolvedValueOnce({ id: 'someone-else' });
    await expect(service.updateProfile('u', 'n', 'taken@x')).rejects.toThrow('EMAIL_IN_USE');
    userRepo.findByEmail.mockResolvedValueOnce(undefined);
    userRepo.updateProfile.mockResolvedValueOnce(undefined);
    await expect(service.updateProfile('u', 'n', 'free@x')).rejects.toThrow('USER_NOT_FOUND');
  });

  it('createProject returns the created record or fails loudly', async () => {
    userRepo.listProjectsByUserId.mockImplementation(async () => [
      projRecord(userRepo.createProjectForUser.mock.calls.at(-1)?.[1], 'owner'),
    ]);
    const p = await service.createProject('u', '  New  ');
    expect(userRepo.createProjectForUser.mock.calls[0][2]).toBe('New');
    expect(p.role).toBe('owner');
    userRepo.listProjectsByUserId.mockResolvedValueOnce([]);
    await expect(service.createProject('u', 'X')).rejects.toThrow('PROJECT_CREATE_FAILED');
  });

  describe('members', () => {
    beforeEach(() => {
      userRepo.listProjectsByUserId.mockResolvedValue([projRecord(PROJECT_A, 'owner'), projRecord('proj_dev', 'developer')]);
    });

    it('list requires membership', async () => {
      userRepo.listProjectMembers.mockResolvedValue([{ user_id: 'u', name: 'n', email: 'e', role: 'owner', created_at: 'c' }]);
      await expect(service.listProjectMembers('u', PROJECT_A)).resolves.toHaveLength(1);
      await expect(service.listProjectMembers('u', 'proj_other')).rejects.toThrow('PROJECT_ACCESS_DENIED');
    });

    it('add/update/remove require owner', async () => {
      for (const p of ['proj_dev', 'proj_other']) {
        await expect(service.addProjectMember('u', p, 'x@y', 'developer')).rejects.toThrow('PROJECT_ACCESS_DENIED');
        await expect(service.updateMemberRole('u', p, 'm', 'owner')).rejects.toThrow('PROJECT_ACCESS_DENIED');
        await expect(service.removeMember('u', p, 'm')).rejects.toThrow('PROJECT_ACCESS_DENIED');
      }
    });

    it('add fails for unknown emails and succeeds for existing users', async () => {
      userRepo.findByEmail.mockResolvedValueOnce(undefined);
      await expect(service.addProjectMember('u', PROJECT_A, 'ghost@x', 'developer')).rejects.toThrow('USER_NOT_FOUND');
      userRepo.findByEmail.mockResolvedValueOnce({ id: 'usr_m' });
      userRepo.getProjectMember.mockResolvedValueOnce({ user_id: 'usr_m', name: 'M', email: 'm@x', role: 'developer', created_at: 'c' });
      await expect(service.addProjectMember('u', PROJECT_A, 'm@x', 'developer')).resolves.toMatchObject({
        userId: 'usr_m',
        role: 'developer',
      });
      expect(userRepo.addProjectMember).toHaveBeenCalledWith(PROJECT_A, 'usr_m', 'developer');
    });

    it('cannot remove the last owner', async () => {
      userRepo.listProjectMembers.mockResolvedValue([
        { user_id: 'u', role: 'owner' },
        { user_id: 'd', role: 'developer' },
      ]);
      await expect(service.removeMember('u', PROJECT_A, 'u')).rejects.toThrow('CANNOT_REMOVE_LAST_OWNER');
      await service.removeMember('u', PROJECT_A, 'd');
      expect(userRepo.removeMember).toHaveBeenCalledWith(PROJECT_A, 'd');
    });

    it('cannot demote the last owner; demoting one of two owners is fine', async () => {
      userRepo.listProjectMembers.mockResolvedValue([
        { user_id: 'u', role: 'owner' },
        { user_id: 'd', role: 'developer' },
      ]);
      await expect(service.updateMemberRole('u', PROJECT_A, 'u', 'developer')).rejects.toThrow('CANNOT_DEMOTE_LAST_OWNER');
      expect(userRepo.updateMemberRole).not.toHaveBeenCalled();
      userRepo.listProjectMembers.mockResolvedValue([
        { user_id: 'u', role: 'owner' },
        { user_id: 'o2', role: 'owner' },
      ]);
      userRepo.getProjectMember.mockResolvedValueOnce({ user_id: 'u', role: 'developer' });
      await service.updateMemberRole('u', PROJECT_A, 'u', 'developer');
      expect(userRepo.updateMemberRole).toHaveBeenCalledWith(PROJECT_A, 'u', 'developer');
    });

    it('the billing owner cannot be demoted or removed until billing moves (KI-7)', async () => {
      userRepo.listProjectMembers.mockResolvedValue([
        { user_id: 'u', role: 'owner' },
        { user_id: 'usr_o', role: 'owner' },
      ]);
      userRepo.updateMemberRole.mockClear();
      userRepo.removeMember.mockClear();
      await expect(service.updateMemberRole('u', PROJECT_A, 'usr_o', 'developer')).rejects.toThrow('BILLING_OWNER_MUST_CHANGE_FIRST');
      await expect(service.removeMember('u', PROJECT_A, 'usr_o')).rejects.toThrow('BILLING_OWNER_MUST_CHANGE_FIRST');
      expect(userRepo.updateMemberRole).not.toHaveBeenCalled();
      expect(userRepo.removeMember).not.toHaveBeenCalled();
      // Making them an owner again is fine.
      userRepo.getProjectMember.mockResolvedValueOnce({ user_id: 'usr_o', role: 'owner' });
      await expect(service.updateMemberRole('u', PROJECT_A, 'usr_o', 'owner')).resolves.toMatchObject({ role: 'owner' });
    });

    it('the database refuses a race where someone became the billing owner meanwhile', async () => {
      userRepo.listProjectMembers.mockResolvedValue([
        { user_id: 'u', role: 'owner' },
        { user_id: 'o2', role: 'owner' },
      ]);
      userRepo.updateMemberRole.mockResolvedValueOnce(undefined);
      userRepo.getProjectMember.mockResolvedValueOnce({ user_id: 'o2', role: 'owner' });
      await expect(service.updateMemberRole('u', PROJECT_A, 'o2', 'developer')).rejects.toThrow('BILLING_OWNER_MUST_CHANGE_FIRST');
      userRepo.updateMemberRole.mockResolvedValueOnce(undefined);
      userRepo.getProjectMember.mockResolvedValueOnce(undefined);
      await expect(service.updateMemberRole('u', PROJECT_A, 'ghost', 'developer')).rejects.toThrow('USER_NOT_FOUND');
      userRepo.removeMember.mockResolvedValueOnce(false);
      await expect(service.removeMember('u', PROJECT_A, 'o2')).rejects.toThrow('BILLING_OWNER_MUST_CHANGE_FIRST');
      userRepo.removeMember.mockResolvedValueOnce(false);
      await expect(service.removeMember('u', PROJECT_A, 'ghost')).resolves.toBeUndefined(); // already gone
    });

    describe('changing who pays (KI-7)', () => {
      beforeEach(() => {
        userRepo.changeBillingOwner.mockClear();
        redis.del.mockClear();
      });
      const asPayer = () => userRepo.listProjectsByUserId.mockResolvedValue([{ ...projRecord(PROJECT_A, 'owner'), owner_user_id: 'u' }]);

      it('the payer hands it to another owner; the ingest owner cache is dropped', async () => {
        asPayer();
        userRepo.getProjectMember.mockResolvedValueOnce({ user_id: 'o2', role: 'owner' });
        const { from } = await service.changeBillingOwner('u', PROJECT_A, 'o2');
        expect(from).toBe('u');
        expect(userRepo.changeBillingOwner).toHaveBeenCalledWith(PROJECT_A, 'u', 'o2');
        expect(redis.del).toHaveBeenCalledWith(`project_owner:${PROJECT_A}`);
      });

      it('an owner who does not pay can take it, but cannot push it onto another owner', async () => {
        userRepo.getProjectMember.mockResolvedValueOnce({ user_id: 'u', role: 'owner' });
        await service.changeBillingOwner('u', PROJECT_A, 'u');
        expect(userRepo.changeBillingOwner).toHaveBeenCalledWith(PROJECT_A, 'usr_o', 'u');
        await expect(service.changeBillingOwner('u', PROJECT_A, 'o2')).rejects.toThrow('NOT_BILLING_OWNER');
      });

      it('refuses non-owners, non-owner targets and a lost race; the current payer is a no-op', async () => {
        await expect(service.changeBillingOwner('u', 'proj_dev', 'u')).rejects.toThrow('PROJECT_ACCESS_DENIED');
        asPayer();
        userRepo.getProjectMember.mockResolvedValueOnce({ user_id: 'd', role: 'developer' });
        await expect(service.changeBillingOwner('u', PROJECT_A, 'd')).rejects.toThrow('BILLING_OWNER_MUST_BE_OWNER');
        userRepo.getProjectMember.mockResolvedValueOnce(undefined);
        await expect(service.changeBillingOwner('u', PROJECT_A, 'x')).rejects.toThrow('BILLING_OWNER_MUST_BE_OWNER');
        userRepo.getProjectMember.mockResolvedValueOnce({ user_id: 'o2', role: 'owner' });
        userRepo.changeBillingOwner.mockResolvedValueOnce(false);
        await expect(service.changeBillingOwner('u', PROJECT_A, 'o2')).rejects.toThrow('BILLING_OWNER_CHANGED');
        userRepo.changeBillingOwner.mockClear();
        await expect(service.changeBillingOwner('u', PROJECT_A, 'u')).resolves.toMatchObject({ from: 'u' });
        expect(userRepo.changeBillingOwner).not.toHaveBeenCalled();
        expect(redis.del).not.toHaveBeenCalled();
      });
    });

    it('member DTOs only accept owner or developer (KI-38)', async () => {
      const { AddMemberDto, UpdateMemberRoleDto } = await import('@modules/users/dto/user.dto');
      expect(AddMemberDto.safeParse({ email: 'm@x.test', role: 'developer' }).success).toBe(true);
      expect(AddMemberDto.safeParse({ email: 'm@x.test', role: 'superadmin' }).success).toBe(false);
      expect(UpdateMemberRoleDto.safeParse({ role: 'owner' }).success).toBe(true);
      expect(UpdateMemberRoleDto.safeParse({ role: 'viewer' }).success).toBe(false);
    });
  });
});

describe('API key prefix (KI-51)', () => {
  it('is pk_live_ only on a production server', async () => {
    const { apiKeyPrefix } = await import('@modules/auth/key-material');
    expect(apiKeyPrefix('production')).toBe('pk_live_');
    expect(apiKeyPrefix('development')).toBe('pk_test_');
    expect(apiKeyPrefix('test')).toBe('pk_test_');
  });
});
