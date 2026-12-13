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
