#!/usr/bin/env node
/**
 * Fills hourly_metrics.server_error_count (5xx per hour, endpoint and method; migration 0022) for
 * hours aggregated before the column existed, from the raw request logs in Mongo. Only rows still
 * NULL are touched, and only hours the raw logs still cover (LOG_RETENTION_DAYS, 90); older rows
 * stay NULL and readers fall back to error_count (4xx + 5xx), which is the stricter number.
 *
 *   npm run db:backfill:server-errors          # uses MONGO_URI and PG_URI (env or repo-root .env)
 *
 * Safe to re-run. Run it when ingest is quiet: an hour still being aggregated while this runs may
 * be counted slightly off.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MongoClient } from 'mongodb';
import pg from 'pg';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = { ...readEnv(path.join(root, '.env')), ...process.env };
const MONGO_URI = env.MONGO_URI ?? 'mongodb://localhost:27018/apexmonitor';
const PG_URI = env.PG_URI ?? 'postgresql://pulse:pulse_dev_password@localhost:9999/apexmonitor';
const LOG_RETENTION_DAYS = 90;
const BATCH = 1000;

function readEnv(file) {
  if (!fs.existsSync(file)) return {};
  return Object.fromEntries(
    fs
      .readFileSync(file, 'utf8')
      .split('\n')
      .map((line) => /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line))
      .filter(Boolean)
      .map((m) => [m[1], m[2].replace(/^['"]|['"]$/g, '')]),
  );
}

async function main() {
  const mongo = new MongoClient(MONGO_URI);
  const db = new pg.Client({ connectionString: PG_URI });
  await Promise.all([mongo.connect(), db.connect()]);
  try {
    // Hours still unknown, and only those the raw logs fully cover (the oldest hour may be partly expired).
    const { rows } = await db.query(
      `SELECT MIN(hour_bucket) AS from_hour, COUNT(*)::int AS n FROM hourly_metrics
        WHERE server_error_count IS NULL AND hour_bucket >= date_trunc('hour', NOW() - $1::interval) + interval '1 hour'`,
      [`${LOG_RETENTION_DAYS} days`],
    );
    const from = rows[0]?.from_hour;
    if (!from || rows[0].n === 0) {
      console.log('Nothing to backfill.');
      return;
    }
    console.log(`Backfilling ${rows[0].n} hourly rows from ${new Date(from).toISOString()} …`);

    const cursor = mongo
      .db()
      .collection('api_logs')
      .aggregate(
        [
          { $match: { timestamp: { $gte: new Date(from) }, statusCode: { $gte: 500 } } },
          {
            $group: {
              _id: {
                projectId: '$projectId',
                endpoint: '$endpoint',
                method: '$method',
                hour: { $dateTrunc: { date: '$timestamp', unit: 'hour', timezone: 'UTC' } },
              },
              n: { $sum: 1 },
            },
          },
        ],
        { allowDiskUse: true },
      );

    let updated = 0;
    let batch = [];
    const flush = async () => {
      if (batch.length === 0) return;
      const values = batch
        .map((_, i) => `($${i * 5 + 1}, $${i * 5 + 2}, $${i * 5 + 3}, $${i * 5 + 4}::timestamptz, $${i * 5 + 5}::int)`)
        .join(', ');
      const res = await db.query(
        `UPDATE hourly_metrics h SET server_error_count = v.n
           FROM (VALUES ${values}) AS v(project_id, endpoint, method, hour_bucket, n)
          WHERE h.project_id = v.project_id AND h.endpoint = v.endpoint AND h.method = v.method
            AND h.hour_bucket = v.hour_bucket AND h.server_error_count IS NULL`,
        batch.flatMap((g) => [g._id.projectId, g._id.endpoint, g._id.method, g._id.hour.toISOString(), g.n]),
      );
      updated += res.rowCount ?? 0;
      batch = [];
    };
    for await (const group of cursor) {
      batch.push(group);
      if (batch.length >= BATCH) await flush();
    }
    await flush();

    // Every other covered hour had no 5xx.
    const zero = await db.query('UPDATE hourly_metrics SET server_error_count = 0 WHERE server_error_count IS NULL AND hour_bucket >= $1', [
      from,
    ]);
    console.log(`Set ${updated} rows with 5xx counts and ${zero.rowCount} rows without any.`);
  } finally {
    await Promise.all([mongo.close(), db.end()]);
  }
}

main().catch((error) => {
  console.error(`backfill-server-errors failed: ${error.message}`);
  process.exit(1);
});
