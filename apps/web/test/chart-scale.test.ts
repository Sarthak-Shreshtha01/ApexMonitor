import { describe, expect, it } from 'vitest';
import { formatCompact, niceTicks } from '@/shared/ui/charts/scale';

describe('niceTicks', () => {
  it('starts at 0 and ends at or above the maximum, in round steps', () => {
    expect(niceTicks(87)).toEqual([0, 25, 50, 75, 100]);
    expect(niceTicks(100)).toEqual([0, 25, 50, 75, 100]);
    expect(niceTicks(7)).toEqual([0, 2, 4, 6, 8]);
    expect(niceTicks(1234)).toEqual([0, 500, 1000, 1500]);
    expect(niceTicks(0.3)).toEqual([0, 0.1, 0.2, 0.3]);
  });

  it('every tick is a multiple of the step and the last covers the data', () => {
    for (const max of [1, 3, 9, 11, 49, 51, 99, 101, 333, 9999, 12_345, 0.07]) {
      const ticks = niceTicks(max);
      expect(ticks[0]).toBe(0);
      expect(ticks.at(-1)!).toBeGreaterThanOrEqual(max);
      const step = ticks[1];
      ticks.forEach((t, i) => expect(t).toBeCloseTo(i * step, 9));
      expect(ticks.length).toBeLessThanOrEqual(6);
    }
  });

  it('uses whole steps for counts', () => {
    expect(niceTicks(1, 4, true)).toEqual([0, 1]);
    expect(niceTicks(3, 4, true)).toEqual([0, 1, 2, 3]);
    expect(niceTicks(10, 4, true)).toEqual([0, 3, 6, 9, 12]);
    expect(niceTicks(87, 4, true)).toEqual([0, 25, 50, 75, 100]);
  });

  it('has a sensible axis when there is no data', () => {
    expect(niceTicks(0)).toEqual([0, 1]);
    expect(niceTicks(Number.NaN)).toEqual([0, 1]);
  });
});

describe('formatCompact', () => {
  it('shortens large counts', () => {
    expect(formatCompact(950)).toBe('950');
    expect(formatCompact(1200)).toBe('1.2k');
    expect(formatCompact(25_000)).toBe('25k');
    expect(formatCompact(3_400_000)).toBe('3.4M');
    expect(formatCompact(2.5)).toBe('2.5');
  });
});
