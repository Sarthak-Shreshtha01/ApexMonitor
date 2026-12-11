'use client';

import { useMemo } from 'react';
import type { OverviewMetricsResponse } from '@/features/metrics/api/metrics.service';
import type { Timeframe } from '@/shared/time/timeRange';
import { fillHourly } from '@/shared/time/timeRange';
import { formatDateTime } from '@/shared/format/dates';
import { formatAxisTime, formatLatency, formatPercent } from '@/shared/format/metrics';
import { Panel, StatCard } from '@/shared/ui/Page';
import { TimeSeriesChart } from '@/shared/ui/charts/TimeSeriesChart';
import { CHART } from '@/shared/ui/charts/chartColors';

interface Props {
  summary: OverviewMetricsResponse['summary'] | undefined;
  series: OverviewMetricsResponse['series'];
  liveRps?: number;
  timeframe: Timeframe;
}

/** Headline numbers plus volume and latency charts, each on its own labelled axis. */
export function LiveThroughputCard({ summary, series, liveRps, timeframe }: Props) {
  const hours = useMemo(
    () => fillHourly(series, timeframe, (bucket) => ({ bucket, requestCount: 0, errorCount: 0, avgLatency: 0 })),
    [series, timeframe],
  );

  // Requests per minute: the live rate when connected, else the timeframe average (KI-49).
  const requestsPerMinute = liveRps !== undefined ? liveRps * 60 : (summary?.requestsPerMinute ?? 0);
  const totalErrors = summary?.totalErrors ?? 0;
  const formatX = (t: string | number) => formatAxisTime(t, timeframe);

  return (
    <>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label="Throughput"
          value={
            <>
              {requestsPerMinute.toLocaleString('en-US', { maximumFractionDigits: 1 })}
              <span className="ml-1.5 text-sm font-normal text-secondary">req/min</span>
            </>
          }
          hint={liveRps !== undefined ? 'Last minute' : `${timeframe} average`}
        />
        <StatCard
          label="Avg latency"
          value={summary ? formatLatency(summary.avgLatency) : '—'}
          hint={summary ? `p99 ${formatLatency(summary.p99Latency)}` : undefined}
        />
        <StatCard
          label="Error rate"
          value={summary ? formatPercent(summary.errorRate) : '—'}
          hint={`${totalErrors.toLocaleString('en-US')} errors`}
          tone={totalErrors === 0 ? 'neutral' : (summary?.errorRate ?? 0) >= 5 ? 'bad' : 'warn'}
        />
        <StatCard label="Requests" value={(summary?.totalRequests ?? 0).toLocaleString('en-US')} hint={`Last ${timeframe}`} />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <Panel id="live-requests" title="Requests per hour" description="Errors (4xx and 5xx) in red">
          <TimeSeriesChart
            kind="bar"
            integer
            height={180}
            ariaLabel="Requests per hour"
            data={hours.map((h) => ({ t: h.bucket, values: { ok: Math.max(0, h.requestCount - h.errorCount), errors: h.errorCount } }))}
            series={[
              { key: 'ok', label: 'Successful', color: CHART.primary },
              { key: 'errors', label: 'Errors', color: CHART.error },
            ]}
            formatX={formatX}
            tooltipExtra={(p) => {
              const total = (p.values.ok ?? 0) + (p.values.errors ?? 0);
              return [
                { label: 'Error rate', value: total > 0 ? formatPercent(((p.values.errors ?? 0) / total) * 100) : '—' },
                { label: 'At', value: formatDateTime(String(p.t)) },
              ];
            }}
          />
        </Panel>
        <Panel id="live-latency" title="Average latency per hour" description="Hours without requests show as 0">
          <TimeSeriesChart
            kind="area"
            height={180}
            ariaLabel="Average latency per hour"
            data={hours.map((h) => ({ t: h.bucket, values: { avg: h.avgLatency } }))}
            series={[{ key: 'avg', label: 'Avg latency', color: CHART.redirect }]}
            formatX={formatX}
            formatY={formatLatency}
          />
        </Panel>
      </div>
    </>
  );
}
