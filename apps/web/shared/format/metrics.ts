const oneDecimal = (value: number): string =>
  value.toLocaleString('en-US', { maximumFractionDigits: 1 });

/**
 * A request rate that stays readable at any traffic level: req/min from one request a minute
 * upwards, req/hour below that (an RPS average of a quiet day rounds to 0.00).
 */
export function formatRequestRate(perMinute: number): string {
  if (!Number.isFinite(perMinute) || perMinute <= 0) return 'No requests';
  if (perMinute >= 1) return `${oneDecimal(perMinute)} req/min`;
  return `${oneDecimal(perMinute * 60)} req/hour`;
}

/** The API stores `XX` when it doesn't know where a request came from. */
export function regionLabel(code: string | null | undefined): string {
  return !code || code === 'XX' ? 'Unknown' : code;
}
