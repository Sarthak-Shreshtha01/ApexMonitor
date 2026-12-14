import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeRedis } from '../../helpers/fakes';

const redis = new FakeRedis();
vi.mock('@infrastructure/redis', () => ({ getRedis: () => redis }));
vi.mock('@infrastructure/db/postgres', () => ({ getPg: () => ({ query: vi.fn() }) }));

const { pruneExpiredRows, RetentionWorker, RETENTION_BATCH, RETENTION_LOCK_KEY, RETENTION_TARGETS } =
  await import('@workers/retention.worker');

/** A db whose DELETEs report the given row counts in turn, then 0. */
function fakeDb(counts: number[]) {
  const query = vi.fn(async () => ({ rowCount: counts.shift() ?? 0 }));
  return { query };
}

describe('pruneExpiredRows (KI-53)', () => {
  it('deletes each table in batches until a batch comes back short', async () => {
    // hourly_metrics: two full batches and a short one; the other tables: nothing.
    const db = fakeDb([RETENTION_BATCH, RETENTION_BATCH, 12]);
    const deleted = await pruneExpiredRows(db as never);
    expect(deleted.hourly_metrics).toBe(2 * RETENTION_BATCH + 12);
    expect(deleted.hourly_rum_metrics).toBe(0);
    expect(db.query).toHaveBeenCalledTimes(3 + (RETENTION_TARGETS.length - 1));
  });

  it('passes the retention days and batch size as parameters, per table and column', async () => {
    const db = fakeDb([]);
    await pruneExpiredRows(db as never);
    RETENTION_TARGETS.forEach((target, i) => {
      const [sql, params] = db.query.mock.calls[i] as unknown as [string, unknown[]];
      expect(sql).toContain(`DELETE FROM ${target.table}`);
      expect(sql).toContain(`WHERE ${target.column} < NOW() - make_interval(days => $1) LIMIT $2`);
      expect(params).toEqual([target.days, RETENTION_BATCH]);
    });
  });

  it('stops after maxBatches per table, leaving the rest for the next pass', async () => {
    const db = { query: vi.fn(async () => ({ rowCount: RETENTION_BATCH })) };
    const deleted = await pruneExpiredRows(db as never, 3);
    expect(deleted.insights).toBe(3 * RETENTION_BATCH);
    expect(db.query).toHaveBeenCalledTimes(3 * RETENTION_TARGETS.length);
  });

  it('keeps summaries longer than raw logs, and insights as long as the logs they point at', async () => {
    const days = Object.fromEntries(RETENTION_TARGETS.map((t) => [t.table, t.days]));
    expect(days.hourly_metrics).toBeGreaterThan(365);
    expect(days.insights).toBe(90);
  });
});

describe('RetentionWorker', () => {
  beforeEach(() => {
    redis.store.clear();
  });

  it('only the replica that takes the lock prunes', async () => {
    const db = fakeDb([]);
    const first = new RetentionWorker(() => db as never);
    const second = new RetentionWorker(() => db as never);
    expect(await first.runOnce()).toBe(true);
    expect(await second.runOnce()).toBe(false);
    expect(redis.store.has(RETENTION_LOCK_KEY)).toBe(true);
    expect(db.query).toHaveBeenCalledTimes(RETENTION_TARGETS.length);
  });

  it('a failing pass is logged, not thrown, and frees the worker', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const worker = new RetentionWorker(() => ({ query: vi.fn().mockRejectedValue(new Error('db down')) }) as never);
    expect(await worker.runOnce()).toBe(false);
    expect(worker.isBusy()).toBe(false);
    expect(error).toHaveBeenCalledWith(expect.stringContaining('RetentionWorker'), 'db down');
    error.mockRestore();
  });
});
