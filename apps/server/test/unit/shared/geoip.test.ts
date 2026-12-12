import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const table: Record<string, string | undefined> = { '8.8.8.8': 'US', '2a00:1450::1': 'DE', '49.36.0.1': 'IN', '9.9.9.9': 'bad' };
const get = vi.fn((ip: string) => (ip in table ? { country: { iso_code: table[ip] } } : null));
vi.mock('maxmind', () => ({
  Reader: class {
    version: string;
    constructor(buffer: Buffer) {
      this.version = buffer.toString();
      if (!this.version.startsWith('mmdb')) throw new Error('not a database');
    }
    // Version "mmdb-v2" (the monthly update) moved 8.8.8.8 to Canada.
    get = (ip: string) => (this.version === 'mmdb-v2' && ip === '8.8.8.8' ? { country: { iso_code: 'CA' } } : get(ip));
  },
}));
const { countryOf, resetGeoIp } = await import('@shared/net/geoip');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'geoip-'));
const dbFile = path.join(dir, 'country.mmdb');
fs.writeFileSync(dbFile, 'mmdb');
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('GeoIP country lookup', () => {
  beforeEach(() => resetGeoIp(dbFile));

  it('maps IPv4, IPv6 and IPv4-mapped IPv6 addresses to ISO country codes', () => {
    expect(countryOf('8.8.8.8')).toBe('US');
    expect(countryOf('2a00:1450::1')).toBe('DE');
    expect(countryOf('::ffff:49.36.0.1')).toBe('IN');
  });

  it('is XX for unknown, private, invalid or missing addresses, and for odd database values', () => {
    expect(countryOf('203.0.113.7')).toBe('XX');
    expect(countryOf('not-an-ip')).toBe('XX');
    expect(countryOf('')).toBe('XX');
    expect(countryOf(undefined)).toBe('XX');
    expect(countryOf('9.9.9.9')).toBe('XX');
    get.mockImplementationOnce(() => {
      throw new Error('corrupt');
    });
    expect(countryOf('8.8.8.8')).toBe('XX');
  });

  it('picks up a replaced file (the monthly update) within 10 minutes, without a restart', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-12T10:00:00Z'));
      expect(countryOf('8.8.8.8')).toBe('US');
      fs.writeFileSync(dbFile, 'mmdb-v2');
      fs.utimesSync(dbFile, new Date('2026-12-12T10:05:00Z'), new Date('2026-12-12T10:05:00Z'));
      vi.setSystemTime(new Date('2026-12-12T10:06:00Z'));
      expect(countryOf('8.8.8.8')).toBe('US'); // checked at most every 10 minutes
      vi.setSystemTime(new Date('2026-12-12T10:11:00Z'));
      expect(countryOf('8.8.8.8')).toBe('CA');
      // A broken replacement keeps the database that was working.
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      fs.writeFileSync(dbFile, 'garbage');
      fs.utimesSync(dbFile, new Date('2026-12-12T10:20:00Z'), new Date('2026-12-12T10:20:00Z'));
      vi.setSystemTime(new Date('2026-12-12T10:30:00Z'));
      expect(countryOf('8.8.8.8')).toBe('CA');
      warn.mockRestore();
    } finally {
      fs.writeFileSync(dbFile, 'mmdb');
      vi.useRealTimers();
    }
  });

  it('without a database (unset, missing or unreadable file) every address is XX, with one warning', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    resetGeoIp(null);
    expect(countryOf('8.8.8.8')).toBe('XX');
    resetGeoIp(path.join(dir, 'missing.mmdb'));
    expect(countryOf('8.8.8.8')).toBe('XX');
    expect(countryOf('8.8.8.8')).toBe('XX');
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});
