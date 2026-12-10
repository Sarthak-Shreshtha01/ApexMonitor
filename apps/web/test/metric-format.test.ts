import { describe, expect, it } from 'vitest';
import { formatRequestRate, regionLabel } from '@/shared/format/metrics';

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
    expect(regionLabel('IN')).toBe('IN');
  });
});
