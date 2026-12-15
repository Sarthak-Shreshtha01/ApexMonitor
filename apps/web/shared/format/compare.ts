import type { Tone } from '@/shared/ui/Page';

export interface Change {
  /** "+12%", "−3.1 pts", "new" or "" when there is nothing to compare. */
  text: string;
  tone: Tone;
}

/**
 * A value against the previous period. `higherIsWorse` colours the direction (latency, errors);
 * rates in percent compare in points, everything else relative. Small moves stay neutral.
 */
export function compareTo(current: number, previous: number, opts: { higherIsWorse?: boolean; points?: boolean } = {}): Change {
  const { higherIsWorse = false, points = false } = opts;
  if (!Number.isFinite(current) || !Number.isFinite(previous)) return { text: '', tone: 'neutral' };
  if (points) {
    const diff = current - previous;
    if (Math.abs(diff) < 0.1) return { text: 'no change', tone: 'neutral' };
    const worse = higherIsWorse ? diff > 0 : diff < 0;
    return {
      text: `${diff > 0 ? '+' : '−'}${Math.abs(diff).toFixed(1)} pts`,
      tone: Math.abs(diff) >= 1 ? (worse ? 'bad' : 'good') : 'neutral',
    };
  }
  if (previous === 0) return current === 0 ? { text: 'no change', tone: 'neutral' } : { text: 'new', tone: 'neutral' };
  const change = ((current - previous) / previous) * 100;
  if (Math.abs(change) < 1) return { text: 'no change', tone: 'neutral' };
  const worse = higherIsWorse ? change > 0 : change < 0;
  const shown = Math.abs(change) >= 10 ? Math.round(Math.abs(change)) : Math.abs(change).toFixed(1);
  return { text: `${change > 0 ? '+' : '−'}${shown}%`, tone: Math.abs(change) >= 10 ? (worse ? 'bad' : 'good') : 'neutral' };
}
