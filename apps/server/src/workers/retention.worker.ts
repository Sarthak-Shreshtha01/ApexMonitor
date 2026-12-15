import type { Pool } from 'pg';
import { getPg } from '@infrastructure/db/postgres';
import { getRedis } from '@infrastructure/redis';
import { INSTANCE_ID } from '@shared/instance';
import {
  AGGREGATE_RETENTION_DAYS,
  ALERT_EVENT_RETENTION_DAYS,
  INSIGHT_RETENTION_DAYS,
  ENDED_SESSION_RETENTION_DAYS,
} from '@shared/constants/retention';

export const RETENTION_TICK_MS = 60 * 60_000;
/** One replica runs each pass; the lock expires on its own. */
export const RETENTION_LOCK_KEY = 'retention:tick';
/** Rows per DELETE, so no statement holds locks for long on a big table. */
export const RETENTION_BATCH = 5_000;

/** What is pruned, by which timestamp column, after how many days. */
export const RETENTION_TARGETS = [
  { table: 'hourly_metrics', column: 'hour_bucket', days: AGGREGATE_RETENTION_DAYS },
  { table: 'hourly_rum_metrics', column: 'hour_bucket', days: AGGREGATE_RETENTION_DAYS },
  { table: 'insights', column: 'created_at', days: INSIGHT_RETENTION_DAYS },
  { table: 'alert_events', column: 'triggered_at', days: ALERT_EVENT_RETENTION_DAYS },
  { table: 'remediation_runs', column: 'created_at', days: ALERT_EVENT_RETENTION_DAYS },
  { table: 'user_sessions', column: 'expires_at', days: ENDED_SESSION_RETENTION_DAYS },
] as const;

type Db = Pick<Pool, 'query'>;

/**
 * Deletes rows older than their retention, in batches, until none are left (or `maxBatches` per
 * table, so one pass never runs for long: the rest goes next hour). Table and column names are
 * constants above, never input. Returns rows deleted per table.
 */
export async function pruneExpiredRows(db: Db, maxBatches = 200): Promise<Record<string, number>> {
  const deleted: Record<string, number> = {};
  for (const target of RETENTION_TARGETS) {
    let total = 0;
    for (let batch = 0; batch < maxBatches; batch += 1) {
      const { rowCount } = await db.query(
        `DELETE FROM ${target.table} WHERE id IN (
           SELECT id FROM ${target.table} WHERE ${target.column} < NOW() - make_interval(days => $1) LIMIT $2
         )`,
        [target.days, RETENTION_BATCH],
      );
      total += rowCount ?? 0;
      if ((rowCount ?? 0) < RETENTION_BATCH) break;
    }
    deleted[target.table] = total;
  }
  return deleted;
}

/** Hourly: prunes Postgres summaries older than their retention (KI-53). */
export class RetentionWorker {
  private interval: NodeJS.Timeout | null = null;
  private running = false;

  constructor(private readonly db: () => Db = getPg) {}

  start(): void {
    console.log('👷 [Worker] RetentionWorker started, every hour');
    this.interval = setInterval(() => void this.runOnce(), RETENTION_TICK_MS);
    void this.runOnce();
  }

  stop(): void {
    if (this.interval) clearInterval(this.interval);
    this.interval = null;
  }

  isBusy(): boolean {
    return this.running;
  }

  async runOnce(): Promise<boolean> {
    if (this.running) return false;
    this.running = true;
    try {
      const won = await getRedis().set(RETENTION_LOCK_KEY, INSTANCE_ID, 'PX', RETENTION_TICK_MS - 60_000, 'NX');
      if (won !== 'OK') return false;
      const deleted = await pruneExpiredRows(this.db());
      const summary = Object.entries(deleted)
        .filter(([, n]) => n > 0)
        .map(([table, n]) => `${table} ${n}`);
      if (summary.length > 0) console.log(`🧹 [RetentionWorker] deleted: ${summary.join(', ')}`);
      return true;
    } catch (error) {
      console.error('❌ [RetentionWorker] pass failed:', (error as Error).message);
      return false;
    } finally {
      this.running = false;
    }
  }
}
