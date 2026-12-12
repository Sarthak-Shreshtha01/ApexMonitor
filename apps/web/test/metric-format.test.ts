import { describe, expect, it } from 'vitest';
import { axisLabelIndexes, formatAxisTime, formatLatency, formatPercent, formatRequestRate, regionLabel } from '@/shared/format/metrics';

// KI-49: headline numbers must be readable at any traffic level.
describe('formatRequestRate', () => {
  it('uses req/min when there is at least one request a minute', () => {
    expect(formatRequestRate(1)).toBe('1 req/min');
    expect(formatRequestRate(42.456)).toBe('42.5 req/min');
    expect(formatRequestRate(12_500)).toBe('12,500 req/min');
  });

  it('switches to req/hour for low traffic instead of rounding to zero', () => {
    expect(formatRequestRate(400 / (24 * 60))).toBe('16.7 req/hour');
    expect(formatRequestRate(5 / (24 * 60))).toBe('0.2 req/hour');
    expect(formatRequestRate(1 / (24 * 60))).toBe('< 0.1 req/hour'); // one request a day, not "0"
  });

  it('says "No requests" for zero', () => {
    expect(formatRequestRate(0)).toBe('No requests');
  });
});

describe('regionLabel', () => {
  it('shows "Unknown" for the placeholder code and blanks', () => {
    expect(regionLabel('XX')).toBe('Unknown');
    expect(regionLabel('')).toBe('Unknown');
    expect(regionLabel(null)).toBe('Unknown');
    expect(regionLabel('IN')).toBe('India');
    expect(regionLabel('DE')).toBe('Germany');
    expect(regionLabel('south')).toBe('south');
  });
});

// Latency was shown as 1002.2ms, 129.52ms and 2.80s on the same screen.
describe('formatLatency', () => {
  it('uses whole milliseconds below a second and seconds above', () => {
    expect(formatLatency(0.42)).toBe('0.4ms');
    expect(formatLatency(76.4)).toBe('76ms');
    expect(formatLatency(129.52)).toBe('130ms');
    expect(formatLatency(1002.2)).toBe('1.00s');
    expect(formatLatency(2804)).toBe('2.80s');
    expect(formatLatency(12_400)).toBe('12.4s');
  });

  it('shows a dash for missing or invalid values', () => {
    expect(formatLatency(undefined)).toBe('—');
    expect(formatLatency(Number.NaN)).toBe('—');
    expect(formatLatency(-1)).toBe('—');
  });
});

describe('formatPercent', () => {
  it('keeps at most one decimal', () => {
    expect(formatPercent(2.5934)).toBe('2.6%');
    expect(formatPercent(0)).toBe('0%');
    expect(formatPercent(100)).toBe('100%');
    expect(formatPercent(undefined)).toBe('—');
  });
});

// The Overview chart labelled a 24-hour series with its first five buckets (00:30–04:30).
describe('axisLabelIndexes', () => {
  it('spreads labels over the whole series, first and last included', () => {
    expect(axisLabelIndexes(24, 5)).toEqual([0, 6, 12, 17, 23]);
    expect(axisLabelIndexes(3, 5)).toEqual([0, 1, 2]);
    expect(axisLabelIndexes(0, 5)).toEqual([]);
    expect(axisLabelIndexes(10, 1)).toEqual([9]);
  });
});

describe('formatAxisTime', () => {
  it('adds the day for a week-long range', () => {
    const at = '2026-12-10T18:30:00Z';
    expect(formatAxisTime(at, '24h', 'en-GB')).not.toMatch(/Dec/);
    expect(formatAxisTime(at, '7d', 'en-GB')).toMatch(/Dec/);
    expect(formatAxisTime('nope', '24h')).toBe('');
  });
});
