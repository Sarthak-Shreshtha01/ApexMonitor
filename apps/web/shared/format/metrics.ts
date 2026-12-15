const oneDecimal = (value: number): string => value.toLocaleString('en-US', { maximumFractionDigits: 1 });

/**
 * A request rate that stays readable at any traffic level: req/min from one request a minute
 * upwards, req/hour below that (an RPS average of a quiet day rounds to 0.00).
 */
export function formatRequestRate(perMinute: number): string {
  if (!Number.isFinite(perMinute) || perMinute <= 0) return 'No requests';
  if (perMinute >= 1) return `${oneDecimal(perMinute)} req/min`;
  if (perMinute * 60 < 0.1) return '< 0.1 req/hour';
  return `${oneDecimal(perMinute * 60)} req/hour`;
}

/** The API stores `XX` when it doesn't know where a request came from. */
const countryNames = typeof Intl !== 'undefined' && 'DisplayNames' in Intl ? new Intl.DisplayNames(['en'], { type: 'region' }) : null;

/** Country name for an ISO code (`IN` → "India"); "Unknown" for the `XX` placeholder and blanks. */
export function regionLabel(code: string | null | undefined): string {
  if (!code || code === 'XX') return 'Unknown';
  if (!/^[A-Z]{2}$/.test(code)) return code;
  try {
    return countryNames?.of(code) ?? code;
  } catch {
    return code;
  }
}

/**
 * A latency in one consistent style: `0.4ms`, `76ms`, `352ms`, `1.00s`, `12.4s`.
 * Whole milliseconds below a second (sub-ms precision is noise), seconds above.
 */
export function formatLatency(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) return '—';
  if (ms < 10) return `${Number(ms.toFixed(1))}ms`;
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 10_000) return `${(ms / 1000).toFixed(2)}s`;
  return `${(ms / 1000).toFixed(1)}s`;
}

/** A percentage with at most one decimal and no trailing zeros: `2.6%`, `0%`, `100%`. */
export function formatPercent(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return `${oneDecimal(value)}%`;
}

/**
 * `count` indexes spread evenly over a series of `length` points, always including the first
 * and the last: axis labels for the whole chart, not just its start.
 */
export function axisLabelIndexes(length: number, count: number): number[] {
  if (length <= 0 || count <= 0) return [];
  if (length <= count) return Array.from({ length }, (_, i) => i);
  if (count === 1) return [length - 1];
  return Array.from({ length: count }, (_, i) => Math.round((i * (length - 1)) / (count - 1)));
}

/** Time of day for short ranges, day and time for a week. */
export function formatAxisTime(value: string | number | Date, timeframe: string, locale?: string): string {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  if (timeframe === '7d') return d.toLocaleString(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  return d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
}

/** Counts in tiles and tables: 950, 3.3k, 1.25M. */
export function formatCount(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  return `${value}`;
}

/** Durations in tiles: 45s, 3m 05s, 1h 12m. */
export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '—';
  if (seconds < 60) return `${Math.round(seconds)}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${String(Math.round(seconds % 60)).padStart(2, '0')}s`;
  return `${Math.floor(seconds / 3600)}h ${String(Math.floor((seconds % 3600) / 60)).padStart(2, '0')}m`;
}
