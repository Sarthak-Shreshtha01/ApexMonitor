import { describe, expect, it } from 'vitest';
import { parseTrustProxy } from '@shared/net/trust-proxy';

describe('parseTrustProxy (KI-54)', () => {
  it('is off unless configured', () => {
    expect(parseTrustProxy(undefined)).toBe(false);
    expect(parseTrustProxy('')).toBe(false);
    expect(parseTrustProxy('false')).toBe(false);
    expect(parseTrustProxy('0')).toBe(false);
  });

  it('takes a hop count or Express address list', () => {
    expect(parseTrustProxy('1')).toBe(1);
    expect(parseTrustProxy(' 2 ')).toBe(2);
    expect(parseTrustProxy('loopback, 10.0.0.0/8')).toBe('loopback, 10.0.0.0/8');
  });

  it('refuses true, which would trust any client-sent X-Forwarded-For', () => {
    expect(() => parseTrustProxy('true')).toThrow(/number of proxies/);
  });
});
