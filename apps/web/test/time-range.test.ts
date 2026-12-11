import { describe, expect, it } from 'vitest';
import { getTimeRange } from '@/shared/time/timeRange';

describe('getTimeRange', () => {
  const now = Date.parse('2026-12-11T11:41:35.000Z');

  it('starts at the top of the UTC hour, like the API', () => {
    expect(getTimeRange('1h', now)).toEqual({ from: '2026-12-11T10:00:00.000Z', to: '2026-12-11T11:41:35.000Z' });
    expect(getTimeRange('24h', now).from).toBe('2026-12-10T11:00:00.000Z');
    expect(getTimeRange('7d', now).from).toBe('2026-12-04T11:00:00.000Z');
  });
});
