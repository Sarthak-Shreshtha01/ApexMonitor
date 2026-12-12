#!/usr/bin/env node
/**
 * Downloads the free DB-IP "IP to Country Lite" database (MaxMind DB format) and replaces the
 * file the API reads (GEOIP_DB_PATH). The API notices the new file within 10 minutes; no restart.
 *
 *   npm run geoip:update                       # → data/geoip/dbip-country-lite.mmdb
 *   GEOIP_DB_PATH=/srv/geoip/country.mmdb npm run geoip:update
 *   npm run geoip:update -- --force            # download even if this month's file is in place
 *
 * DB-IP publishes a new file at the start of each month; run this monthly (cron). Licence:
 * CC BY 4.0, attribution required wherever the data is shown ("IP geolocation by DB-IP",
 * linking to https://db-ip.com). The dashboard shows it under country breakdowns.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import zlib from 'node:zlib';

const target = path.resolve(process.env.GEOIP_DB_PATH || 'data/geoip/dbip-country-lite.mmdb');
const month = (offset) => {
  const d = new Date();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - offset);
  return d.toISOString().slice(0, 7);
};

fs.mkdirSync(path.dirname(target), { recursive: true });
const tmp = `${target}.download`;
const stamp = `${target}.month`; // which month's file is in place, so a daily run downloads only when needed

const current = fs.existsSync(target) && fs.existsSync(stamp) ? fs.readFileSync(stamp, 'utf8').trim() : null;
if (current === month(0) && !process.argv.includes('--force')) {
  console.log(`GeoIP database ${current} is current (${target})`);
  process.exit(0);
}

let lastError;
// This month's file appears in the first days of the month; fall back to last month's.
for (const m of [month(0), month(1)]) {
  const url = `https://download.db-ip.com/free/dbip-country-lite-${m}.mmdb.gz`;
  try {
    const res = await fetch(url);
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
    await pipeline(Readable.fromWeb(res.body), zlib.createGunzip(), fs.createWriteStream(tmp));
    const size = fs.statSync(tmp).size;
    if (size < 1_000_000) throw new Error(`file too small (${size} bytes)`);
    fs.renameSync(tmp, target); // atomic: the API never reads a half-written file
    fs.writeFileSync(stamp, m);
    console.log(`GeoIP database ${m} → ${target} (${(size / 1e6).toFixed(1)} MB)`);
    process.exit(0);
  } catch (error) {
    lastError = error;
    console.warn(`${url}: ${error.message}`);
    fs.rmSync(tmp, { force: true });
  }
}
console.error(`GeoIP update failed: ${lastError?.message}`);
process.exit(1);
