import { beforeEach, describe, expect, it, vi } from 'vitest';

const query = vi.fn();
vi.mock('@infrastructure/db/postgres', () => ({ getPg: () => ({ query }) }));

const { OutboxStore, OUTBOX_LEASE_SECONDS, OUTBOX_MAX_ATTEMPTS, outboxRetryDelaySeconds } = await import('@shared/outbox/outbox');

const message = (attempts: number) => ({ id: 7, topic: 'alert.webhook', projectId: 'proj_a', payload: {}, attempts });

describe('OutboxStore', () => {
  const store = new OutboxStore();
  beforeEach(() => query.mockReset());

  it('claims due rows with a lease, oldest id first, with numbers as numbers', async () => {
    query.mockResolvedValueOnce({
      rows: [
        { id: '12', topic: 'alert.realtime', project_id: 'proj_a', payload: { a: 1 }, attempts: '2' },
        { id: '3', topic: 'alert.webhook', project_id: null, payload: {}, attempts: '1' },
      ],
    });
    const claimed = await store.claim(50);
    expect(claimed).toEqual([
      { id: 3, topic: 'alert.webhook', projectId: null, payload: {}, attempts: 1 },
      { id: 12, topic: 'alert.realtime', projectId: 'proj_a', payload: { a: 1 }, attempts: 2 },
    ]);
    const [sql, params] = query.mock.calls[0];
    expect(sql).toMatch(/FOR UPDATE SKIP LOCKED/);
    expect(params).toEqual([50, OUTBOX_LEASE_SECONDS]);
  });

  it('marks a delivery done and clears the lease and error', async () => {
    query.mockResolvedValueOnce({ rows: [] });
    await store.markDelivered(7);
    expect(query.mock.calls[0][0]).toMatch(/delivered_at = NOW\(\).*locked_until = NULL.*last_error = NULL/s);
    expect(query.mock.calls[0][1]).toEqual([7]);
  });

  it('schedules a retry with backoff while attempts remain', async () => {
    query.mockResolvedValueOnce({ rows: [] });
    expect(await store.markFailed(message(3), 'HTTP 502', false)).toBe('retry');
    const [sql, params] = query.mock.calls[0];
    expect(sql).toMatch(/available_at = NOW\(\) \+ make_interval/);
    expect(params).toEqual([7, 'HTTP 502', outboxRetryDelaySeconds(3)]);
  });

  it('gives up on a permanent error or the last attempt, keeping a bounded error text', async () => {
    query.mockResolvedValue({ rows: [] });
    expect(await store.markFailed(message(1), 'unsafe URL', true)).toBe('failed');
    expect(await store.markFailed(message(OUTBOX_MAX_ATTEMPTS), 'x'.repeat(5000), false)).toBe('failed');
    for (const [sql] of query.mock.calls) expect(sql).toMatch(/failed_at = NOW\(\)/);
    expect(query.mock.calls[1][1][1]).toHaveLength(2000);
  });

  it('deletes old delivered rows and reports how many', async () => {
    query.mockResolvedValueOnce({ rowCount: 4 });
    expect(await store.deleteOldDelivered()).toBe(4);
    query.mockResolvedValueOnce({ rowCount: null });
    expect(await store.deleteOldDelivered()).toBe(0);
  });
});

describe('outboxRetryDelaySeconds', () => {
  it('doubles from 30 s and caps at an hour', () => {
    expect([1, 2, 3, 8, 20].map(outboxRetryDelaySeconds)).toEqual([30, 60, 120, 3600, 3600]);
  });
});
