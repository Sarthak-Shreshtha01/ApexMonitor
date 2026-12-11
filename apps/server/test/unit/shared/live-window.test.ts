import { describe, expect, it } from 'vitest';
import { FakeRedis } from '../../helpers/fakes';
import {
  LIVE_BUCKET_SECONDS,
  LIVE_HISTORY_BUCKETS,
  liveBucketOf,
  readLiveSnapshot,
  recordLiveTraffic,
  summarizeLive,
} from '@shared/live/live-window';

const P = 'proj_live';
const log = (o: Partial<{ method: string; endpoint: string; statusCode: number; latencyMs: number }> = {}) => ({
  method: 'GET',
  endpoint: '/a',
  statusCode: 200,
  latencyMs: 100,
  ...o,
});
const BUCKET_MS = LIVE_BUCKET_SECONDS * 1000;
// A bucket boundary, so "now" below is unambiguous.
const T0 = liveBucketOf(Date.UTC(2026, 11, 12, 10, 0, 0)) * BUCKET_MS;

describe('live traffic window', () => {
  it('steady traffic gives a steady rate (the old counter kept growing: its expiry moved with every batch)', async () => {
    const redis = new FakeRedis();
    // 10 requests per second for two minutes, one batch a second
    for (let s = 0; s < 120; s += 1)
      await recordLiveTraffic(
        redis as never,
        P,
        Array.from({ length: 10 }, () => log()),
        T0 + s * 1000,
      );
    for (const after of [30, 60, 120]) {
      const snap = await readLiveSnapshot(redis as never, P, T0 + after * 1000 + 1);
      expect(snap.rps, `after ${after}s`).toBe(10);
    }
  });

  it('reads only completed buckets: the one still filling does not count', async () => {
    const redis = new FakeRedis();
    await recordLiveTraffic(redis as never, P, [log(), log()], T0 + 1000); // bucket 0
    await recordLiveTraffic(redis as never, P, [log()], T0 + BUCKET_MS + 1000); // bucket 1, still filling below
    const snap = await readLiveSnapshot(redis as never, P, T0 + BUCKET_MS + 2000);
    expect(snap.series).toHaveLength(LIVE_HISTORY_BUCKETS);
    expect(snap.series.at(-1)).toMatchObject({ t: T0, requests: 2 });
    expect(snap.series.reduce((s, p) => s + p.requests, 0)).toBe(2);
  });

  it('errors, latency and per-endpoint numbers', async () => {
    const redis = new FakeRedis();
    await recordLiveTraffic(
      redis as never,
      P,
      [
        log({ endpoint: '/a', latencyMs: 100 }),
        log({ endpoint: '/a', latencyMs: 300, statusCode: 500 }),
        log({ endpoint: '/b', method: 'POST', latencyMs: 50.4, statusCode: 404 }),
        log({ endpoint: '/a', latencyMs: 200 }),
      ],
      T0,
    );
    const snap = await readLiveSnapshot(redis as never, P, T0 + BUCKET_MS);
    expect(snap).toMatchObject({ bucketSeconds: 5, windowSeconds: 10, rps: 0.4, errorRate: 50, avgLatencyMs: 162.5 });
    expect(snap.series.at(-1)).toEqual({ t: T0, requests: 4, errors: 2, avgMs: 162.5 });
    expect(snap.topEndpoints).toEqual([
      { endpoint: 'GET /a', requests: 3, rps: 0.05, errorRate: 33.33, avgMs: 200 },
      { endpoint: 'POST /b', requests: 1, rps: 0.02, errorRate: 100, avgMs: 50 },
    ]);
  });

  it('an idle project reads as zeros with a full, empty history', async () => {
    const snap = await readLiveSnapshot(new FakeRedis() as never, P, T0);
    expect(snap).toMatchObject({ rps: 0, errorRate: 0, avgLatencyMs: 0, topEndpoints: [] });
    expect(snap.series.every((p) => p.requests === 0 && p.avgMs === 0)).toBe(true);
    expect(snap.series[1].t - snap.series[0].t).toBe(BUCKET_MS);
  });

  it('an empty batch writes nothing; summarizeLive weights latency by requests', async () => {
    const redis = new FakeRedis();
    await recordLiveTraffic(redis as never, P, [], T0);
    expect(redis.hashes.size).toBe(0);
    expect(
      summarizeLive([
        { t: 0, requests: 1, errors: 0, avgMs: 1000 },
        { t: 1, requests: 9, errors: 1, avgMs: 100 },
      ]),
    ).toEqual({ rps: 1, errorRate: 10, avgLatencyMs: 190 });
  });
});
