import { describe, expect, it } from 'vitest';
import { base32Decode, base32Encode, matchTotp, newTotpSecret, otpauthUri, totpCode, totpStep } from '@shared/auth/totp';
import { openSecret, sealSecret } from '@shared/auth/secret-box';
import { hashRecoveryCode, newRecoveryCodes } from '@modules/auth/mfa.service';

// RFC 6238 appendix B, SHA-1 secret "12345678901234567890", last 6 of the 8-digit values.
const RFC_SECRET = base32Encode(Buffer.from('12345678901234567890'));
const RFC_VECTORS: Array<[number, string]> = [
  [59, '287082'],
  [1111111109, '081804'],
  [1111111111, '050471'],
  [1234567890, '005924'],
  [2000000000, '279037'],
];

describe('TOTP', () => {
  it('matches the RFC 6238 test vectors', () => {
    expect(RFC_SECRET).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    for (const [t, code] of RFC_VECTORS) expect(totpCode(RFC_SECRET, totpStep(t * 1000))).toBe(code);
  });

  it('base32 round-trips any bytes, and ignores case, spaces and padding when reading', () => {
    for (const n of [0, 1, 5, 19, 20, 33]) {
      const buf = Buffer.from(Array.from({ length: n }, (_, i) => (i * 37 + 11) % 256));
      expect(base32Decode(base32Encode(buf)).equals(buf)).toBe(true);
    }
    expect(base32Decode('gezd gnbv-gy3t qojq==').equals(base32Decode('GEZDGNBVGY3TQOJQ'))).toBe(true);
    expect(() => base32Decode('GEZ1')).toThrow('INVALID_BASE32');
  });

  it('accepts the current code and one step of drift either way, and returns its step', () => {
    const secret = newTotpSecret();
    expect(base32Decode(secret)).toHaveLength(20);
    const now = 1_700_000_000_000;
    const step = totpStep(now);
    expect(matchTotp(secret, totpCode(secret, step), now)).toBe(step);
    expect(matchTotp(secret, totpCode(secret, step - 1), now)).toBe(step - 1);
    expect(matchTotp(secret, totpCode(secret, step + 1), now)).toBe(step + 1);
    expect(matchTotp(secret, totpCode(secret, step - 2), now)).toBeNull();
    expect(matchTotp(secret, '12345', now)).toBeNull();
    expect(matchTotp(secret, 'abcdef', now)).toBeNull();
    const spaced = totpCode(secret, step).replace(/^(\d{3})/, '$1 ');
    expect(matchTotp(secret, spaced, now)).toBe(step);
  });

  it('builds the otpauth URI authenticator apps import', () => {
    const raw = otpauthUri('ABCDEFGH', 'a@b.co');
    expect(raw.startsWith('otpauth://totp/ApexMonitor%3Aa%40b.co?')).toBe(true);
    const uri = new URL(raw);
    expect(Object.fromEntries(uri.searchParams)).toEqual({
      secret: 'ABCDEFGH',
      issuer: 'ApexMonitor',
      algorithm: 'SHA1',
      digits: '6',
      period: '30',
    });
  });
});

describe('secret box', () => {
  it('round-trips, with a fresh IV each time', () => {
    const a = sealSecret('JBSWY3DPEHPK3PXP', 'totp');
    const b = sealSecret('JBSWY3DPEHPK3PXP', 'totp');
    expect(a).not.toBe(b);
    expect(a).not.toContain('JBSWY3DPEHPK3PXP');
    expect(openSecret(a, 'totp')).toBe('JBSWY3DPEHPK3PXP');
  });

  it('refuses tampered values and values sealed for another purpose', () => {
    const sealed = sealSecret('secret', 'totp');
    const [v, iv, tag, ct] = sealed.split('.');
    const flipped = Buffer.from(ct, 'base64url');
    flipped[0] ^= 1;
    expect(() => openSecret([v, iv, tag, flipped.toString('base64url')].join('.'), 'totp')).toThrow();
    expect(() => openSecret(sealed, 'other')).toThrow();
    expect(() => openSecret('v2.x.y.z', 'totp')).toThrow('INVALID_SEALED_SECRET');
  });
});

describe('recovery codes', () => {
  it('are ten distinct xxxxx-xxxxx codes, compared without case, spaces or the dash', () => {
    const codes = newRecoveryCodes();
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    for (const c of codes) expect(c).toMatch(/^[a-z2-9]{5}-[a-z2-9]{5}$/);
    expect(hashRecoveryCode(' ABCDE-fghjk ')).toBe(hashRecoveryCode('abcdefghjk'));
  });
});
