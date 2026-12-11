import { describe, expect, it } from 'vitest';
import { errorRateTone, latencyTone, statusTone } from '@/shared/format/severity';

describe('severity colours', () => {
  it('status codes: 2xx good, 3xx info, 4xx warn, 5xx bad', () => {
    expect([200, 201, 304, 404, 429, 500, 502].map(statusTone)).toEqual(['good', 'good', 'info', 'warn', 'warn', 'bad', 'bad']);
  });

  it('latency: neutral under 1 s, warn from 1 s, bad from 3 s', () => {
    expect([0, 999, 1000, 2999, 3000, Number.NaN].map(latencyTone)).toEqual(['neutral', 'neutral', 'warn', 'warn', 'bad', 'neutral']);
  });

  it('error rate: good up to 1 %, warn above, bad from 5 %; neutral without requests', () => {
    expect([0, 1, 1.1, 4.9, 5, 50].map((p) => errorRateTone(p, 10))).toEqual(['good', 'good', 'warn', 'warn', 'bad', 'bad']);
    expect(errorRateTone(50, 0)).toBe('neutral');
  });
});
