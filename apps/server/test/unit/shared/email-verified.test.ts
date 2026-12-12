import { describe, expect, it, vi } from 'vitest';
import { FakePg } from '../../helpers/fakes';

const pg = new FakePg();
vi.mock('@infrastructure/db/postgres', () => ({ getPg: () => pg }));
const { assertEmailVerified, requireVerifiedEmail } = await import('@shared/auth/email-verified');

describe('email confirmation guard', () => {
  it('passes for a confirmed account, by user id', async () => {
    pg.respond([{ email_verified_at: new Date() }]);
    await expect(assertEmailVerified('usr_1')).resolves.toBeUndefined();
    expect(pg.calls.at(-1)!.params).toEqual(['usr_1']);
  });

  it('refuses an unconfirmed, unknown or anonymous account', async () => {
    pg.respond([{ email_verified_at: null }]);
    await expect(assertEmailVerified('usr_1')).rejects.toThrow('EMAIL_NOT_VERIFIED');
    await expect(assertEmailVerified('usr_missing')).rejects.toThrow('EMAIL_NOT_VERIFIED');
    await expect(assertEmailVerified(undefined)).rejects.toThrow('EMAIL_NOT_VERIFIED');
  });

  it('as middleware: next() when confirmed, next(error) otherwise', async () => {
    pg.respond([{ email_verified_at: new Date() }]);
    const ok = await new Promise((resolve) => requireVerifiedEmail({ user: { id: 'u' } } as never, {} as never, resolve));
    expect(ok).toBeUndefined();
    const err = await new Promise((resolve) => requireVerifiedEmail({ user: { id: 'u' } } as never, {} as never, resolve));
    expect((err as Error).message).toBe('EMAIL_NOT_VERIFIED');
  });
});
