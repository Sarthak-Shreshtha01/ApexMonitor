import { describe, expect, it } from 'vitest';
import { formatDate, formatDateTime } from '@/shared/format/dates';

describe('date formatting (KI-51)', () => {
  it('spells out the month so day and month cannot be confused', () => {
    expect(formatDateTime('2026-12-10T12:44:05Z', 'en-GB', 'UTC')).toBe('10 Dec 2026, 12:44:05');
    expect(formatDateTime('2026-12-10T12:44:05Z', 'en-US', 'UTC')).toMatch(/^Dec 10, 2026/);
    expect(formatDate('2026-12-10T12:44:05Z', 'en-GB', 'UTC')).toBe('10 Dec 2026');
  });

  it('shows a dash for missing or invalid dates instead of "Invalid Date"', () => {
    expect(formatDateTime('nope')).toBe('—');
    expect(formatDate('')).toBe('—');
  });
});
