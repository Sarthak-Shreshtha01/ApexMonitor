import { StatCard } from '@/shared/ui/Page';

const compact = (value: number) => Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(value);

/** Headline RUM counts for the timeframe. Every value comes straight from /rum/overview. */
export function GlobalPulseCards({
  pageViews,
  uniqueVisitors,
  uniqueSessions,
}: {
  pageViews: number;
  uniqueVisitors: number;
  uniqueSessions: number;
}) {
  const pagesPerSession = uniqueSessions > 0 ? (pageViews / uniqueSessions).toFixed(1) : '0';
  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
      <StatCard label="Page Views" value={compact(pageViews)} />
      <StatCard label="Sessions" value={compact(uniqueSessions)} />
      <StatCard label="Unique Visitors" value={compact(uniqueVisitors)} />
      <StatCard label="Pages per Session" value={pagesPerSession} />
    </div>
  );
}
