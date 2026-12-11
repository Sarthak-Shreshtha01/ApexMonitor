import { describe, expect, it } from 'vitest';
import { fillHourly, getTimeRange } from '@/shared/time/timeRange';

describe('getTimeRange', () => {
  const now = Date.parse('2026-12-11T11:41:35.000Z');

  it('starts at the top of the UTC hour, like the API', () => {
    expect(getTimeRange('1h', now)).toEqual({ from: '2026-12-11T10:00:00.000Z', to: '2026-12-11T11:41:35.000Z' });
    expect(getTimeRange('24h', now).from).toBe('2026-12-10T11:00:00.000Z');
    expect(getTimeRange('7d', now).from).toBe('2026-12-04T11:00:00.000Z');
  });
});

describe('fillHourly', () => {
  const now = Date.parse('2026-12-11T11:41:00Z');
  const empty = (bucket: string) => ({ bucket, n: 0 });

  it('returns every hour of the window, keeping rows that exist', () => {
    const rows = [{ bucket: '2026-12-11T10:00:00.000Z', n: 7 }];
    expect(fillHourly(rows, '1h', empty, now)).toEqual([
      { bucket: '2026-12-11T10:00:00.000Z', n: 7 },
      { bucket: '2026-12-11T11:00:00.000Z', n: 0 },
    ]);
  });

  it('covers 24h with 25 hourly points and 7d with 169', () => {
    expect(fillHourly([], '24h', empty, now)).toHaveLength(25);
    expect(fillHourly([], '7d', empty, now)).toHaveLength(169);
    expect(fillHourly([], '24h', empty, now)[0].bucket).toBe('2026-12-10T11:00:00.000Z');
  });
});
