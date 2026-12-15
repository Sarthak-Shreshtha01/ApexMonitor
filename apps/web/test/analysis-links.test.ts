import { describe, expect, it } from 'vitest';
import { analysisUrl, lastHour, windowAround } from '@/features/analysis/model/links';
import { ROUTES } from '@/shared/routes/routes';
import { isProtectedPath } from '@/shared/routes/session-gate';

describe('analysis links', () => {
  it('builds a window URL with an optional endpoint that survives odd characters', () => {
    const url = analysisUrl({
      from: new Date('2026-12-13T04:00:00Z'),
      to: new Date('2026-12-13T05:00:00Z'),
      method: 'POST',
      endpoint: '/v1/payments/:id?x=1&y',
    });
    expect(url.startsWith(`${ROUTES.dashboard.analysis}?`)).toBe(true);
    const p = new URLSearchParams(url.split('?').slice(1).join('?'));
    expect(Object.fromEntries(p)).toEqual({
      from: '2026-12-13T04:00:00.000Z',
      to: '2026-12-13T05:00:00.000Z',
      method: 'POST',
      endpoint: '/v1/payments/:id?x=1&y',
    });
    expect(analysisUrl({ from: new Date(0), to: new Date(60_000) })).not.toContain('endpoint');
  });

  it('a window around a firing is 30 min before to 15 after, never past now', () => {
    const at = '2026-12-13T04:30:00Z';
    expect(windowAround(at, Date.parse('2026-12-14T00:00:00Z'))).toEqual({
      from: new Date('2026-12-13T04:00:00Z'),
      to: new Date('2026-12-13T04:45:00Z'),
    });
    expect(windowAround(at, Date.parse('2026-12-13T04:31:00Z')).to).toEqual(new Date('2026-12-13T04:31:00Z'));
  });

  it('the last hour ends at the top of the current minute', () => {
    expect(lastHour(Date.parse('2026-12-13T04:30:42Z'))).toEqual({
      from: new Date('2026-12-13T03:30:00Z'),
      to: new Date('2026-12-13T04:30:00Z'),
    });
  });

  it('the analysis page needs a session', () => {
    expect(isProtectedPath(ROUTES.dashboard.analysis)).toBe(true);
  });
});
