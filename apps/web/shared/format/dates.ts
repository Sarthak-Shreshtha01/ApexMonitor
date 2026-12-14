/**
 * Dates with the month spelled out ("10 Dec 2026, 12:44:05"), so 10/12 vs 12/10 can't be
 * misread. Uses the browser's locale for order and the viewer's time zone.
 */
const DATE_TIME: Intl.DateTimeFormatOptions = {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
};
const DATE_ONLY: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' };

const valid = (d: Date) => !Number.isNaN(d.getTime());

export function formatDateTime(value: string | number | Date, locale?: string, timeZone?: string): string {
  const d = new Date(value);
  return valid(d) ? d.toLocaleString(locale, { ...DATE_TIME, timeZone }) : '—';
}

export function formatDate(value: string | number | Date, locale?: string, timeZone?: string): string {
  const d = new Date(value);
  return valid(d) ? d.toLocaleDateString(locale, { ...DATE_ONLY, timeZone }) : '—';
}

/** Time of day only ("1:44:05 pm"), for narrow screens where the date is implied. */
export function formatTimeOfDay(value: string | number | Date, locale?: string, timeZone?: string): string {
  const d = new Date(value);
  return valid(d) ? d.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit', second: '2-digit', timeZone }) : '—';
}

/** "just now", "5 min ago", "3 h ago", "2 days ago"; older than a week gives the date. */
export function formatAgo(value: string | number | Date, now: number, locale?: string): string {
  const d = new Date(value);
  if (!valid(d)) return '—';
  const seconds = Math.max(0, Math.round((now - d.getTime()) / 1000));
  if (seconds < 60) return 'just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)} h ago`;
  const days = Math.floor(seconds / 86_400);
  if (days < 7) return days === 1 ? 'yesterday' : `${days} days ago`;
  return formatDate(d, locale);
}
