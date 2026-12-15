import { describe, expect, it } from 'vitest';
import { detectChanges } from '@/features/insights/model/changes';
import type { EndpointCompare, WindowStats } from '@/features/metrics/api/explorer.service';

const stats = (s: Partial<WindowStats>): WindowStats => ({
  requests: 0,
  errors: 0,
  errorRate: 0,
  p50: 0,
  p95: 0,
  p99: 0,
  avg: 0,
  apdex: 1,
  ...s,
});
const row = (endpoint: string, current: Partial<WindowStats>, previous: Partial<WindowStats>): EndpointCompare => ({
  method: 'GET',
  endpoint,
  current: stats(current),
  previous: stats(previous),
});

describe('detectChanges', () => {
  it('finds regressions and ranks them before improvements', () => {
    const changes = detectChanges([
      row('/fast', { requests: 1000, p95: 50 }, { requests: 1000, p95: 200 }),
      row('/slow', { requests: 1000, p95: 900 }, { requests: 1000, p95: 300 }),
      row('/errors', { requests: 500, errors: 50, errorRate: 10 }, { requests: 500, errors: 5, errorRate: 1 }),
    ]);
    expect(changes.map((c) => [c.kind, c.endpoint])).toEqual([
      ['errors_up', '/errors'],
      ['slower', '/slow'],
      ['faster', '/fast'],
    ]);
    expect(changes[1]).toMatchObject({ before: 300, after: 900, regression: true });
  });

  it('new and vanished endpoints, traffic swings', () => {
    const kinds = detectChanges([
      row('/new', { requests: 200 }, {}),
      row('/gone', {}, { requests: 300 }),
      row('/busy', { requests: 900 }, { requests: 300 }),
    ]).map((c) => c.kind);
    expect(kinds).toEqual(['gone', 'traffic_up', 'new']);
  });

  it('ignores quiet endpoints and small moves', () => {
    expect(
      detectChanges([
        row('/quiet', { requests: 10, errors: 9, errorRate: 90 }, { requests: 10 }),
        row('/steady', { requests: 1000, p95: 110, errors: 10, errorRate: 1 }, { requests: 1050, p95: 100, errors: 8, errorRate: 0.76 }),
        row('/tiny-ms', { requests: 1000, p95: 8 }, { requests: 1000, p95: 4 }), // +100% but only 4 ms
      ]),
    ).toEqual([]);
  });
});
