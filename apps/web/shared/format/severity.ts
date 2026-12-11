import type { Tone } from '@/shared/ui/Page';

/**
 * How serious a value looks, so the same response code or latency gets the same colour on
 * every page. Latency: under 300 ms is fine, from 1 s it is slow, from 3 s very slow.
 */
export const SLOW_MS = 1000;
export const VERY_SLOW_MS = 3000;

export function statusTone(code: number): Tone {
  if (code >= 500) return 'bad';
  if (code >= 400) return 'warn';
  if (code >= 300) return 'info';
  return 'good';
}

export function latencyTone(ms: number): Tone {
  if (!Number.isFinite(ms)) return 'neutral';
  if (ms >= VERY_SLOW_MS) return 'bad';
  if (ms >= SLOW_MS) return 'warn';
  return 'neutral';
}

/** Error rate in percent: up to 1 % is normal background noise for most APIs. */
export function errorRateTone(percent: number, requests = 1): Tone {
  if (!requests || !Number.isFinite(percent)) return 'neutral';
  if (percent >= 5) return 'bad';
  if (percent > 1) return 'warn';
  return 'good';
}

export const TONE_TEXT_CLASS: Record<Tone, string> = {
  neutral: 'text-on-surface-variant',
  good: 'text-success',
  warn: 'text-warning',
  bad: 'text-error',
  info: 'text-primary',
};
