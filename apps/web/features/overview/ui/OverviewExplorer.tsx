'use client';

import { useMemo } from 'react';
import { RefreshCcw } from 'lucide-react';
import { useProjectStore } from '@/features/projects/state/project.store';
import { useDashboardStore } from '@/features/dashboard/state/dashboard.store';
import { useMetricsOverview, useMetricsOperations } from '@/features/metrics/hooks/useMetrics';
import { formatAxisTime, formatCount, formatLatency, formatPercent, formatRequestRate, regionLabel } from '@/shared/format/metrics';
import { useActiveProject } from '@/features/projects/hooks/useActiveProject';
import { OnboardingCard } from './OnboardingCard';
import { formatDateTime } from '@/shared/format/dates';
import { BUTTON, PageContainer, PageHeader, Panel, StatCard } from '@/shared/ui/Page';
import { TimeSeriesChart } from '@/shared/ui/charts/TimeSeriesChart';
import { fillHourly } from '@/shared/time/timeRange';
import { CHART } from '@/shared/ui/charts/chartColors';
import Link from 'next/link';
import { GeoAttribution } from '@/shared/ui/GeoAttribution';
import { ROUTES } from '@/shared/routes/routes';
import { errorRateTone, latencyTone, TONE_TEXT_CLASS } from '@/shared/format/severity';
import { useEndpointsCompare, useLatencyHeatmap } from '@/features/metrics/hooks/useExplorer';
import { detectChanges } from '@/features/insights/model/changes';
import { ChangesList } from '@/features/insights/ui/ChangesList';
import { SloSummary } from '@/features/slos/ui/SloSummary';
import { LatencyHeatmap } from '@/shared/ui/charts/LatencyHeatmap';

export function OverviewExplorer() {
  const activeProject = useActiveProject();
  const activeProjectId = useProjectStore((state) => state.activeProjectId);
  const timeframe = useDashboardStore((state) => state.timeframe);
  const overviewQuery = useMetricsOverview(activeProjectId, timeframe);
  const operationsQuery = useMetricsOperations(activeProjectId, timeframe);
  const heatmap = useLatencyHeatmap();
  const compare = useEndpointsCompare();
  const changes = useMemo(() => detectChanges(compare.data ?? []), [compare.data]);
  const regressions = changes.filter((c) => c.regression).length;

  const summary = overviewQuery.data?.summary;
  const series = useMemo(() => overviewQuery.data?.series ?? [], [overviewQuery.data?.series]);
  const topEndpoints = useMemo(() => overviewQuery.data?.topEndpoints ?? [], [overviewQuery.data?.topEndpoints]);
  // Successful and failed requests stacked per interval, on one labelled axis.
  const chartData = useMemo(
    () =>
      fillHourly(series, timeframe, (bucket) => ({ bucket, requestCount: 0, errorCount: 0 })).map((point) => ({
        t: point.bucket,
        values: { ok: Math.max(0, point.requestCount - point.errorCount), errors: point.errorCount },
      })),
    [series, timeframe],
  );

  const filled = useMemo(
    () => fillHourly(series, timeframe, (bucket) => ({ bucket, requestCount: 0, errorCount: 0, avgLatency: 0 })),
    [series, timeframe],
  );
  const sparks = useMemo(
    () => ({
      requests: filled.map((p) => p.requestCount),
      errors: filled.map((p) => (p.requestCount ? (p.errorCount / p.requestCount) * 100 : 0)),
      latency: filled.map((p) => p.avgLatency ?? 0),
    }),
    [filled],
  );

  // Percentiles come from the API, merged over all requests. Never derive them from bucket averages (KI-44).
  const latencyDistribution = {
    p50: summary?.p50Latency ?? 0,
    p95: summary?.p95Latency ?? 0,
    p99: summary?.p99Latency ?? 0,
  };

  const statusModel = useMemo(() => {
    const breakdown = operationsQuery.data?.statusBreakdown;
    if (!breakdown) {
      return { ok: 0, client: 0, server: 0, redirect: 0 };
    }

    const ok = Number(breakdown.ok2xx.rate.toFixed(2));
    const redirect = Number(breakdown.redirect3xx.rate.toFixed(2));
    const client = Number(breakdown.client4xx.rate.toFixed(2));
    const server = Number(breakdown.server5xx.rate.toFixed(2));

    return { ok, client, server, redirect };
  }, [operationsQuery.data?.statusBreakdown]);

  // API requests carry no location until GeoIP lookup exists; a lone "Unknown" bar says nothing.
  const topRegions = (operationsQuery.data?.regions ?? []).filter((region) => regionLabel(region.region) !== 'Unknown');
  const sdkVersions = operationsQuery.data?.sdkVersions ?? [];
  const statusTotal = operationsQuery.data?.totals.requests ?? 0;

  if (!activeProjectId) {
    return (
      <PageContainer>
        <PageHeader title="Overview" />
        <Panel>
          <p className="text-sm text-secondary">Select a project to see its overview.</p>
        </Panel>
      </PageContainer>
    );
  }

  const loading = overviewQuery.isLoading || operationsQuery.isLoading;
  const failed = overviewQuery.isError || operationsQuery.isError;
  const statusRows = [
    { key: 'ok', label: '2xx Success', value: statusModel.ok, color: CHART.success },
    { key: 'redirect', label: '3xx Redirect', value: statusModel.redirect, color: CHART.redirect },
    { key: 'client', label: '4xx Client error', value: statusModel.client, color: CHART.warning },
    { key: 'server', label: '5xx Server error', value: statusModel.server, color: CHART.error },
  ];

  return (
    <PageContainer>
      <PageHeader
        title="Overview"
        description={`${activeProject?.name ?? 'No project'} · last ${timeframe}`}
        actions={
          <button
            type="button"
            onClick={() => {
              overviewQuery.refetch();
              operationsQuery.refetch();
            }}
            className={BUTTON.secondary}
          >
            <RefreshCcw className="w-4 h-4" aria-hidden="true" />
            Refresh
          </button>
        }
      />

      {loading ? <p className="text-sm text-secondary">Loading overview…</p> : null}

      {failed ? (
        <div role="alert" className="rounded-xl border border-error/30 bg-error/10 p-4 text-sm text-error">
          Couldn&apos;t load the overview. Check your connection and refresh.
        </div>
      ) : null}

      {!overviewQuery.isLoading && !overviewQuery.isError && summary && summary.totalRequests === 0 ? (
        <OnboardingCard projectId={activeProjectId} />
      ) : null}

      {!loading && !failed && summary ? (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <StatCard
              label="Requests"
              value={formatCount(summary.totalRequests)}
              hint={summary.totalRequests > 0 ? formatRequestRate(summary.requestsPerMinute) : 'No requests yet'}
              spark={summary.totalRequests > 0 ? sparks.requests : undefined}
            />
            <StatCard
              label="Error rate"
              value={summary.totalRequests > 0 ? formatPercent(summary.errorRate) : '—'}
              valueTone={errorRateTone(summary.errorRate, summary.totalRequests)}
              hint={summary.totalRequests > 0 ? `${summary.totalErrors.toLocaleString('en-US')} errors (4xx and 5xx)` : 'No requests yet'}
              spark={summary.totalRequests > 0 ? sparks.errors : undefined}
              sparkColor={CHART.error}
            />
            <StatCard
              label="p99 latency"
              value={summary.totalRequests > 0 ? formatLatency(summary.p99Latency) : '—'}
              valueTone={summary.totalRequests > 0 ? latencyTone(summary.p99Latency) : 'neutral'}
              hint={
                summary.totalRequests > 0
                  ? `p50 ${formatLatency(summary.p50Latency)} · avg ${formatLatency(summary.avgLatency)}`
                  : 'No requests yet'
              }
              spark={summary.totalRequests > 0 ? sparks.latency : undefined}
              sparkColor={CHART.redirect}
            />
            <StatCard
              label="Apdex"
              value={summary.totalRequests > 0 ? summary.apdex.toFixed(2) : '—'}
              valueTone={summary.totalRequests === 0 ? 'neutral' : summary.apdex >= 0.85 ? 'good' : summary.apdex >= 0.7 ? 'warn' : 'bad'}
              hint={summary.totalRequests === 0 ? 'No requests yet' : summary.apdex >= 0.85 ? 'Healthy' : 'Needs attention'}
            />
          </div>

          <Panel id="traffic" title="Traffic" description="Requests per hour; the red part of each bar failed (4xx or 5xx).">
            <TimeSeriesChart
              kind="bar"
              integer
              ariaLabel="Requests per hour"
              data={chartData}
              series={[
                { key: 'ok', label: 'Successful', color: CHART.primary },
                { key: 'errors', label: 'Errors', color: CHART.error },
              ]}
              formatX={(t) => formatAxisTime(t, timeframe)}
              tooltipExtra={(p) => {
                const total = (p.values.ok ?? 0) + (p.values.errors ?? 0);
                return [
                  { label: 'Error rate', value: total > 0 ? formatPercent(((p.values.errors ?? 0) / total) * 100) : '—' },
                  { label: 'At', value: formatDateTime(String(p.t)) },
                ];
              }}
              emptyText="No requests in this timeframe."
            />
          </Panel>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-5">
            <Panel
              id="latency-heatmap"
              title="Latency heatmap"
              description="Every request by hour and how long it took. Bands that turn amber or red mean users waited."
              className="xl:col-span-3"
            >
              {heatmap.data ? (
                <LatencyHeatmap data={heatmap.data} timeframe={timeframe} />
              ) : (
                <p className="text-sm text-secondary">Loading…</p>
              )}
            </Panel>
            <Panel
              id="what-changed"
              title="What changed"
              description={`Against the ${timeframe} before${regressions ? ` · ${regressions} regression${regressions === 1 ? '' : 's'}` : ''}.`}
              className="xl:col-span-2"
              actions={
                <Link href={ROUTES.dashboard.insights} className="text-xs text-secondary hover:text-on-surface">
                  All insights
                </Link>
              }
            >
              <ChangesList changes={changes} limit={7} empty={compare.isLoading ? 'Loading…' : 'Nothing moved noticeably.'} />
            </Panel>
          </div>

          <SloSummary projectId={activeProjectId} />

          <Panel
            id="endpoints"
            title="Endpoints"
            description={`Busiest first, last ${timeframe}. Select one for its details.`}
            bodyClassName="mt-3 overflow-x-auto"
          >
            {topEndpoints.length === 0 ? (
              <p className="px-5 pb-6 pt-2 text-center text-sm text-secondary">No requests in this timeframe.</p>
            ) : (
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-y border-outline-variant text-xs text-secondary">
                    <th scope="col" className="px-4 sm:px-5 py-2 font-medium">
                      Endpoint
                    </th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">
                      Requests
                    </th>
                    <th scope="col" className="px-3 py-2 text-right font-medium whitespace-nowrap">
                      Error rate
                    </th>
                    <th scope="col" className="hidden sm:table-cell px-3 py-2 text-right font-medium">
                      Avg
                    </th>
                    <th scope="col" className="hidden sm:table-cell px-5 py-2 text-right font-medium">
                      p99
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-outline-variant">
                  {topEndpoints.slice(0, 10).map((row) => (
                    <tr key={`${row.method}:${row.endpoint}`} className="hover:bg-surface-container">
                      <td className="max-w-0 w-full px-4 sm:px-5 py-2">
                        <Link
                          href={ROUTES.dashboard.endpoint(row.method, row.endpoint)}
                          className="flex min-w-0 items-center gap-2 rounded focus-visible:outline-2 focus-visible:outline-primary"
                          aria-label={`${row.method} ${row.endpoint}: endpoint details`}
                        >
                          <span className="w-11 sm:w-14 shrink-0 font-mono text-[11px] font-medium text-muted">{row.method}</span>
                          <span className="truncate font-mono text-[13px] text-on-surface hover:text-primary">{row.endpoint}</span>
                        </Link>
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-on-surface">{formatCount(row.requests)}</td>
                      <td className={`px-3 py-2 text-right tabular-nums ${TONE_TEXT_CLASS[errorRateTone(row.errorRate, row.requests)]}`}>
                        {formatPercent(row.errorRate)}
                      </td>
                      <td
                        className={`hidden sm:table-cell px-3 py-2 text-right tabular-nums ${TONE_TEXT_CLASS[latencyTone(row.avgLatency)]}`}
                      >
                        {formatLatency(row.avgLatency)}
                      </td>
                      <td
                        className={`hidden sm:table-cell px-4 sm:px-5 py-2 text-right tabular-nums ${TONE_TEXT_CLASS[latencyTone(row.p99Latency)]}`}
                      >
                        {formatLatency(row.p99Latency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Panel>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Panel id="latency-distribution" title="Latency distribution">
              <div className="space-y-4">
                <LatencyBar
                  label="P50"
                  value={latencyDistribution.p50}
                  pct={Math.min(100, (latencyDistribution.p50 / Math.max(latencyDistribution.p99, 1)) * 100)}
                />
                <LatencyBar
                  label="P95"
                  value={latencyDistribution.p95}
                  pct={Math.min(100, (latencyDistribution.p95 / Math.max(latencyDistribution.p99, 1)) * 100)}
                />
                <LatencyBar label="P99" value={latencyDistribution.p99} pct={latencyDistribution.p99 > 0 ? 100 : 0} />
              </div>
              <p className="mt-5 pt-4 border-t border-outline-variant text-xs text-muted">
                Computed from {formatCount(summary.totalRequests)} requests in {timeframe}
              </p>
            </Panel>

            <Panel id="status-breakdown" title="Status breakdown" description="Share of requests by response class">
              {statusTotal === 0 ? (
                <p className="py-10 text-center text-sm text-secondary">No requests in this timeframe.</p>
              ) : (
                <div className="space-y-4">
                  <div className="flex h-3 w-full overflow-hidden rounded-full bg-surface-container-high" aria-hidden="true">
                    {statusRows.map((row) => (
                      <div key={row.key} style={{ width: `${row.value}%`, background: row.color }} />
                    ))}
                  </div>
                  <ul className="space-y-2">
                    {statusRows.map((row) => (
                      <li key={row.key} className="flex items-center justify-between text-sm">
                        <span className="inline-flex items-center gap-2 text-on-surface-variant">
                          <span className="w-2.5 h-2.5 rounded-sm" style={{ background: row.color }} aria-hidden="true" />
                          {row.label}
                        </span>
                        <span className="font-medium text-on-surface tabular-nums">{row.value.toFixed(1)}%</span>
                      </li>
                    ))}
                  </ul>
                  <p className="pt-3 border-t border-outline-variant text-xs text-muted">{formatCount(statusTotal)} requests</p>
                </div>
              )}
            </Panel>
          </div>

          {/* Side by side with countries when there are any; otherwise full width, not half an empty row. */}
          <div className={`grid grid-cols-1 gap-4 ${topRegions.length > 0 ? 'lg:grid-cols-2' : ''}`}>
            <Panel id="sdk-versions" title="SDK versions" description="Requests by SDK version">
              <div className="space-y-2">
                {sdkVersions.slice(0, 5).map((item) => (
                  <div
                    key={item.version}
                    className="flex items-center justify-between rounded-lg border border-outline-variant px-3 py-2 text-sm"
                  >
                    <span className="font-mono text-on-surface">{item.version}</span>
                    <span className="text-secondary tabular-nums">
                      {formatCount(item.requests)} req · {formatPercent(item.errorRate)} errors
                    </span>
                  </div>
                ))}
                {sdkVersions.length === 0 ? (
                  <p className="py-6 text-center text-sm text-secondary">No SDK traffic in this timeframe.</p>
                ) : null}
              </div>
            </Panel>

            {/* Countries come from the server's GeoIP database; without one, none are known and the panel is hidden. */}
            {topRegions.length > 0 ? (
              <Panel id="regions" title="Requests by country" description="From the client IP your SDK reports">
                <div className="space-y-3">
                  {topRegions.slice(0, 6).map((region) => {
                    const maxRequests = Math.max(...topRegions.map((item) => item.requests), 1);
                    const width = Math.max(4, Math.round((region.requests / maxRequests) * 100));
                    return (
                      <div key={region.region}>
                        <div className="flex justify-between items-center text-sm mb-1">
                          <span className="text-on-surface">{regionLabel(region.region)}</span>
                          <span className="text-secondary tabular-nums">
                            {formatCount(region.requests)} req · {formatPercent(region.errorRate)} errors
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full bg-surface-container-high overflow-hidden">
                          <div className="h-full rounded-full bg-primary" style={{ width: `${width}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
                <GeoAttribution />
              </Panel>
            ) : null}
          </div>
        </>
      ) : null}
    </PageContainer>
  );
}

function LatencyBar({ label, value, pct }: { label: string; value: number; pct: number }) {
  return (
    <div>
      <div className="flex justify-between items-center mb-1.5 text-sm">
        <span className="text-secondary">{label}</span>
        <span className="font-medium text-on-surface tabular-nums">{formatLatency(value)}</span>
      </div>
      <div className="w-full h-1.5 bg-surface-container-high rounded-full overflow-hidden">
        <div className="h-full rounded-full bg-primary transition-all duration-300" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}
