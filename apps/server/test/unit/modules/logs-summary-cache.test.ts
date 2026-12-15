import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeRedis, PROJECT_A } from '../../helpers/fakes';

const redis = new FakeRedis();
vi.mock('@infrastructure/redis', () => ({ getRedis: () => redis }));
const pending: Array<() => void> = [];
const release = () => pending.splice(0).forEach((r) => r());
const aggregateCalls = vi.fn();
vi.mock('@modules/logs/logs.schema', () => ({
  SUMMARY_INDEX: 'summary_idx',
  ApiLog: {
    find: () => ({ sort: () => ({ skip: () => ({ limit: () => ({ lean: async () => [] }) }) }) }),
    // A slow scan: resolves when the test releases it.
    aggregate: (...a: unknown[]) => {
      aggregateCalls(...a);
      const done = new Promise((r) => pending.push(() => r([{ total: 40, errors: 4, avgLatency: 12.345 }])));
      return Object.assign(done, { hint: () => undefined });
    },
  },
}));

const { LogsRepository, summaryCacheKey, SUMMARY_CACHE_SECONDS } = await import('@modules/logs/logs.repository');
const q = (o: Record<string, unknown> = {}) => ({ projectId: PROJECT_A, page: 1, limit: 50, ...o }) as never;

beforeEach(() => {
  redis.store.clear();
  aggregateCalls.mockClear();
});

describe('logs summary cache (/logs p95 under load)', () => {
  it('a window ending now shares one key per bucket; a closed window keeps its own; filters split keys', () => {
    const now = Date.parse('2026-12-15T12:00:05Z');
    const from = '2026-12-15T11:00:00Z';
    expect(summaryCacheKey(q({ from }), now)).toBe(summaryCacheKey(q({ from, to: '2026-12-15T12:00:04Z' }), now));
    expect(summaryCacheKey(q({ from }), now)).not.toBe(summaryCacheKey(q({ from }), now + SUMMARY_CACHE_SECONDS * 1000));
    expect(summaryCacheKey(q({ from, to: '2026-12-15T11:30:00Z' }), now)).not.toBe(summaryCacheKey(q({ from }), now));
    expect(summaryCacheKey(q({ from, method: 'GET' }), now)).not.toBe(summaryCacheKey(q({ from }), now));
    expect(summaryCacheKey(q({ from }), now)).toMatch(new RegExp(`^logs:${PROJECT_A}:summary:`));
  });

  it('concurrent identical reads share one scan, and the next read comes from the cache', async () => {
    const repo = new LogsRepository();
    const reads = Promise.all([repo.list(q()), repo.list(q()), repo.list(q())]);
    await new Promise((r) => setTimeout(r, 0));
    release();
    const results = await reads;
    expect(aggregateCalls).toHaveBeenCalledTimes(1);
    expect(results.map((r) => r.summary)).toEqual(Array(3).fill({ total: 40, errorRate: 10, avgLatency: 12.35 }));
    expect((await repo.list(q())).total).toBe(40);
    expect(aggregateCalls).toHaveBeenCalledTimes(1);
    expect(redis.setex).toHaveBeenCalledWith(expect.stringMatching(/^logs:/), SUMMARY_CACHE_SECONDS, expect.any(String));
  });

  it('different filters scan separately', async () => {
    const repo = new LogsRepository();
    const reads = Promise.all([repo.list(q({ method: 'GET' })), repo.list(q({ method: 'POST' }))]);
    await new Promise((r) => setTimeout(r, 0));
    release();
    await reads;
    expect(aggregateCalls).toHaveBeenCalledTimes(2);
  });
});
