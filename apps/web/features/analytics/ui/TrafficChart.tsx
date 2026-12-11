import { formatAxisTime } from '@/shared/format/metrics';
import { formatDateTime } from '@/shared/format/dates';
import { fillHourly, type Timeframe } from '@/shared/time/timeRange';
import { Panel } from '@/shared/ui/Page';
import { TimeSeriesChart } from '@/shared/ui/charts/TimeSeriesChart';
import { CHART } from '@/shared/ui/charts/chartColors';

export function TrafficChart({ points, timeframe }: { points: { bucket: string; page_views: number }[]; timeframe: Timeframe }) {
  const hours = fillHourly(points, timeframe, (bucket) => ({ bucket, page_views: 0 }));
  return (
    <Panel id="page-views" title="Page views per hour">
      <TimeSeriesChart
        kind="area"
        integer
        ariaLabel="Page views per hour"
        data={hours.map((h) => ({ t: h.bucket, values: { views: h.page_views } }))}
        series={[{ key: 'views', label: 'Page views', color: CHART.primary }]}
        formatX={(t) => formatAxisTime(t, timeframe)}
        tooltipExtra={(p) => [{ label: 'At', value: formatDateTime(String(p.t)) }]}
      />
    </Panel>
  );
}
