import fs from 'node:fs';
import net from 'node:net';
import { Reader, type CountryResponse } from 'maxmind';
import { config } from '@config';

/** ISO 3166-1 alpha-2 code, or `XX` when unknown (no database, private address, not found). */
export type CountryCode = string;
export const UNKNOWN_COUNTRY = 'XX';

let reader: Reader<CountryResponse> | null | undefined;
let loadedMtimeMs = 0;
let lastCheck = 0;
let warned = false;
let pathOverride: string | null | undefined;
/** How often to look for a replaced file (the monthly update), so no restart is needed. */
const RECHECK_MS = 10 * 60_000;

/** Opens the database, and reopens it when the file is replaced. A missing file means "no countries", with one warning. */
function getReader(
  path = pathOverride === undefined ? config.GEOIP_DB_PATH : (pathOverride ?? undefined),
  now = Date.now(),
): Reader<CountryResponse> | null {
  if (reader !== undefined && now - lastCheck < RECHECK_MS) return reader;
  lastCheck = now;
  if (!path) return (reader = null);
  try {
    const mtimeMs = fs.statSync(path).mtimeMs;
    if (reader && mtimeMs === loadedMtimeMs) return reader;
    reader = new Reader<CountryResponse>(fs.readFileSync(path));
    loadedMtimeMs = mtimeMs;
    warned = false;
    console.log(`🌍 [GeoIP] country database loaded from ${path}`);
  } catch (error) {
    // Keep a database that was working; otherwise run without countries.
    reader ??= null;
    if (!warned) console.warn(`[GeoIP] cannot read ${path} (${(error as Error).message}); requests get no country`);
    warned = true;
  }
  return reader;
}

/** Country of a client IP address. Never throws. */
export function countryOf(ip: string | undefined | null): CountryCode {
  if (!ip) return UNKNOWN_COUNTRY;
  const address = ip.startsWith('::ffff:') ? ip.slice(7) : ip.trim();
  if (net.isIP(address) === 0) return UNKNOWN_COUNTRY;
  const db = getReader();
  if (!db) return UNKNOWN_COUNTRY;
  try {
    const code = db.get(address)?.country?.iso_code;
    return code && /^[A-Z]{2}$/.test(code) ? code : UNKNOWN_COUNTRY;
  } catch {
    return UNKNOWN_COUNTRY;
  }
}

/** Tests: use this database file (or none), instead of GEOIP_DB_PATH. */
export function resetGeoIp(path?: string | null): void {
  reader = undefined;
  loadedMtimeMs = 0;
  lastCheck = 0;
  warned = false;
  pathOverride = path;
}
