import { describe, expect, it } from 'vitest';
import { mergeLiveInsight, type InsightItem } from '@/features/traffic/api/insights.service';

const stored = (message: string, endpoint = '/api/search'): InsightItem => ({
  id: 1,
  projectId: 'p',
  endpoint,
  severity: 'warning',
  type: 'latency_spike',
  message,
  metadata: {},
  isRead: false,
  createdAt: '2026-12-10T18:48:26.000Z',
});
const live = {
  type: 'latency_spike',
  endpoint: '/api/search',
  message: 'Latency spike on GET /api/search',
  timestamp: Date.parse('2026-12-10T18:48:26Z'),
};

describe('mergeLiveInsight', () => {
  it('does not show an insight twice once it is stored', () => {
    expect(mergeLiveInsight([stored(live.message)], live, 'p')).toHaveLength(1);
  });

  it('puts a not-yet-stored live insight first', () => {
    const merged = mergeLiveInsight([stored('older', '/api/checkout')], live, 'p');
    expect(merged.map((item) => item.message)).toEqual([live.message, 'older']);
  });

  it('keeps the stored list when there is nothing live, capped at max', () => {
    expect(
      mergeLiveInsight(
        Array.from({ length: 10 }, (_, i) => stored(`m${i}`)),
        null,
        'p',
      ),
    ).toHaveLength(8);
  });
});
