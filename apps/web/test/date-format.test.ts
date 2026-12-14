import { describe, expect, it } from 'vitest';
import { formatAgo, formatDate, formatDateTime } from '@/shared/format/dates';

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

describe('formatAgo (sessions list)', () => {
  const now = Date.parse('2026-12-15T12:00:00Z');
  it.each([
    ['2026-12-15T11:59:30Z', 'just now'],
    ['2026-12-15T12:00:30Z', 'just now'], // clock skew: never "in the future"
    ['2026-12-15T11:55:00Z', '5 min ago'],
    ['2026-12-15T09:00:00Z', '3 h ago'],
    ['2026-12-14T11:00:00Z', 'yesterday'],
    ['2026-12-12T12:00:00Z', '3 days ago'],
    ['nonsense', '—'],
  ])('%s → %s', (value, expected) => {
    expect(formatAgo(value, now)).toBe(expected);
  });
  it('gives the date for anything older than a week', () => {
    expect(formatAgo('2026-11-01T12:00:00Z', now, 'en-GB')).toBe('1 Nov 2026');
  });
});
