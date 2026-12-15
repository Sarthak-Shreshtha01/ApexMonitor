'use client';

import { useMemo } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, ScrollText } from 'lucide-react';
import { useProjectStore } from '@/features/projects/state/project.store';
import { useDashboardStore } from '@/features/dashboard/state/dashboard.store';
import { explorerService, type EndpointDetail as Detail, type SampledRequest } from '@/features/metrics/api/explorer.service';
import { formatAxisTime, formatCount, formatLatency, formatPercent, formatRequestRate, regionLabel } from '@/shared/format/metrics';
import { errorRateTone, latencyTone, statusTone, TONE_TEXT_CLASS } from '@/shared/format/severity';
import { compareTo } from '@/shared/format/compare';
import { statusMeaning, statusName } from '@/shared/format/http-status';
import { formatDateTime } from '@/shared/format/dates';
import { fillHourly } from '@/shared/time/timeRange';
import { logsSearchUrl, ROUTES } from '@/shared/routes/routes';
import { BUTTON, PageContainer, PageHeader, Panel, StatCard, type Tone } from '@/shared/ui/Page';
import { TimeSeriesChart } from '@/shared/ui/charts/TimeSeriesChart';
import { CHART } from '@/shared/ui/charts/chartColors';

const TONE_BAR: Record<Tone, string> = {
  good: 'bg-success',
  warn: 'bg-warning',
  bad: 'bg-error',
  info: 'bg-primary',
  neutral: 'bg-secondary',
};

function Change({ text, tone }: { text: string; tone: Tone }) {
  if (!text) return null;
  return <span className={TONE_TEXT_CLASS[tone]}>{text} vs previous</span>;
}

function RequestTable({ rows, empty, label }: { rows: SampledRequest[]; empty: string; label: string }) {
  if (rows.length === 0) return <p className="px-5 pb-5 text-sm text-secondary">{empty}</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm" aria-label={label}>
        <thead>
          <tr className="border-y border-outline-variant text-xs text-secondary">
            <th scope="col" className="px-5 py-2 font-medium">
              Time
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Status
            </th>
            <th scope="col" className="px-5 py-2 text-right font-medium">
              Duration
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-outline-variant">
          {rows.map((r) => (
            <tr key={r.reqId} className="hover:bg-surface-container">
              <td className="px-5 py-2">
                <Link href={ROUTES.dashboard.requestDetail(r.reqId)} className="whitespace-nowrap text-on-surface hover:text-primary">
                  {formatDateTime(r.timestamp)}
                </Link>
              </td>
              <td className={`px-3 py-2 tabular-nums ${TONE_TEXT_CLASS[statusTone(r.statusCode)]}`}>
                {r.statusCode} <span className="hidden sm:inline text-secondary">{statusName(r.statusCode)}</span>
              </td>
              <td className={`px-5 py-2 text-right tabular-nums ${TONE_TEXT_CLASS[latencyTone(r.latencyMs)]}`}>
                {formatLatency(r.latencyMs)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Breakdown({
  rows,
  label,
  empty,
}: {
  rows: { key: string; title?: string; requests: number; errorRate: number; avgLatency: number }[];
  label: string;
  empty: string;
}) {
  if (rows.length === 0) return <p className="text-sm text-secondary">{empty}</p>;
  const max = Math.max(...rows.map((r) => r.requests), 1);
  return (
    <ul aria-label={label} className="space-y-3">
      {rows.map((r) => (
        <li key={r.key}>
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="truncate font-mono text-[13px] text-on-surface" title={r.title ?? r.key}>
              {r.key}
            </span>
            <span className="shrink-0 tabular-nums text-xs text-secondary">
              {formatCount(r.requests)} req ·{' '}
              <span className={TONE_TEXT_CLASS[errorRateTone(r.errorRate, r.requests)]}>{formatPercent(r.errorRate)} errors</span> ·{' '}
              {formatLatency(r.avgLatency)}
            </span>
          </div>
          <div className="mt-1 h-1.5 rounded-full bg-surface-container-high">
            <div className="h-1.5 rounded-full bg-primary" style={{ width: `${(r.requests / max) * 100}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

/** One endpoint in depth, like an APM transaction or resource page, for the global timeframe. */
export function EndpointDetail({ method, path }: { method: string; path: string }) {
  const projectId = useProjectStore((s) => s.activeProjectId);
  const timeframe = useDashboardStore((s) => s.timeframe);
  const query = useQuery({
    queryKey: ['metrics', 'endpoint', projectId, timeframe, method, path],
    queryFn: () => explorerService.endpoint(projectId!, timeframe, method, path),
    enabled: !!projectId && !!path,
    refetchInterval: 30_000,
  });
  const d: Detail | undefined = query.data;

  const filled = useMemo(
    () =>
      fillHourly(d?.series ?? [], timeframe, (bucket) => ({ bucket, requests: 0, errors: 0, p50: 0, p95: 0, p99: 0 })).map((p) => ({
        t: p.bucket,
        p,
      })),
    [d?.series, timeframe],
  );
  const trafficData = filled.map(({ t, p }) => ({ t, values: { ok: Math.max(0, p.requests - p.errors), errors: p.errors } }));
  const latencyData = filled.map(({ t, p }) => ({ t, values: { p50: p.p50, p95: p.p95, p99: p.p99 } }));
  const maxBucket = Math.max(...(d?.latencyDistribution ?? []).map((b) => b.count), 1);
  const regions = (d?.regions ?? []).filter((r) => regionLabel(r.region) !== 'Unknown');

  const back = (
    <Link href={ROUTES.dashboard.endpoints} className="inline-flex items-center gap-1 text-sm text-secondary hover:text-on-surface">
      <ChevronLeft className="h-4 w-4" aria-hidden /> All endpoints
    </Link>
  );

  if (!path) {
    return (
      <PageContainer>
        {back}
        <p className="text-sm text-secondary">Choose an endpoint from the list.</p>
      </PageContainer>
    );
  }

  return (
    <PageContainer>
      <div className="space-y-3">
        {back}
        <PageHeader
          title={`${method} ${path}`}
          description={`Last ${timeframe}, compared with the ${timeframe} before. Refreshes every 30 s.`}
          actions={
            <Link href={logsSearchUrl(path)} className={BUTTON.secondary}>
              <ScrollText className="h-4 w-4" aria-hidden /> View requests
            </Link>
          }
        />
      </div>

      {query.isLoading ? (
        <p className="text-sm text-secondary">Loading…</p>
      ) : query.isError || !d ? (
        <p role="alert" className="text-sm text-error">
          Couldn&apos;t load this endpoint. Try refreshing the page.
        </p>
      ) : d.summary.requests === 0 ? (
        <Panel>
          <p className="text-sm text-secondary">
            No {method} requests to <span className="font-mono">{path}</span> in the last {timeframe}. Try a longer timeframe.
          </p>
        </Panel>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            <StatCard
              label="Requests"
              value={formatCount(d.summary.requests)}
              hint={
                <>
                  {formatRequestRate(d.summary.requestsPerMinute)} · {/* More or less traffic is neither good nor bad by itself. */}
                  <Change {...compareTo(d.summary.requests, d.previous.requests)} tone="neutral" />
                </>
              }
            />
            <StatCard
              label="Error rate"
              value={formatPercent(d.summary.errorRate)}
              valueTone={errorRateTone(d.summary.errorRate, d.summary.requests)}
              hint={
                <>
                  {formatCount(d.summary.errors)} failed ·{' '}
                  <Change {...compareTo(d.summary.errorRate, d.previous.errorRate, { higherIsWorse: true, points: true })} />
                </>
              }
            />
            <StatCard
              label="p50 latency"
              value={formatLatency(d.summary.p50)}
              hint={<Change {...compareTo(d.summary.p50, d.previous.p50, { higherIsWorse: true })} />}
            />
            <StatCard
              label="p95 latency"
              value={formatLatency(d.summary.p95)}
              valueTone={latencyTone(d.summary.p95)}
              hint={<Change {...compareTo(d.summary.p95, d.previous.p95, { higherIsWorse: true })} />}
            />
            <StatCard
              label="Apdex"
              value={d.summary.apdex.toFixed(2)}
              valueTone={d.summary.apdex >= 0.94 ? 'good' : d.summary.apdex >= 0.85 ? 'warn' : 'bad'}
              hint={`p99 ${formatLatency(d.summary.p99)} · avg ${formatLatency(d.summary.avg)}`}
            />
          </div>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <Panel id="traffic" title="Traffic" description="Requests per hour; the red part failed (4xx or 5xx).">
              <TimeSeriesChart
                kind="bar"
                integer
                ariaLabel={`Requests per hour for ${method} ${path}`}
                data={trafficData}
                series={[
                  { key: 'ok', label: 'Successful', color: CHART.primary },
                  { key: 'errors', label: 'Errors', color: CHART.error },
                ]}
                formatX={(t) => formatAxisTime(t, timeframe)}
              />
            </Panel>
            <Panel
              id="latency"
              title="Latency"
              description="Percentiles per hour, from every request in the hour. Hours without requests show as 0."
            >
              <TimeSeriesChart
                kind="line"
                ariaLabel={`Latency percentiles per hour for ${method} ${path}`}
                data={latencyData}
                series={[
                  { key: 'p50', label: 'p50', color: CHART.success },
                  { key: 'p95', label: 'p95', color: CHART.warning },
                  { key: 'p99', label: 'p99', color: CHART.error },
                ]}
                formatX={(t) => formatAxisTime(t, timeframe)}
                formatY={(v) => formatLatency(v)}
              />
            </Panel>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Panel id="status-codes" title="Status codes" description="Every response code this endpoint returned.">
              <ul aria-label="Status codes" className="space-y-3">
                {d.statusCodes.map((s) => (
                  <li key={s.statusCode}>
                    <div className="flex items-baseline justify-between gap-3 text-sm">
                      <span className={`tabular-nums font-medium ${TONE_TEXT_CLASS[statusTone(s.statusCode)]}`}>
                        {s.statusCode} <span className="font-normal text-on-surface">{statusName(s.statusCode)}</span>
                      </span>
                      <span className="tabular-nums text-xs text-secondary">
                        {formatCount(s.count)} · {formatPercent(s.share)}
                      </span>
                    </div>
                    <div className="mt-1 h-1.5 rounded-full bg-surface-container-high">
                      <div
                        className={`h-1.5 rounded-full ${TONE_BAR[statusTone(s.statusCode)]}`}
                        style={{ width: `${Math.max(s.share, 1)}%` }}
                      />
                    </div>
                    {s.statusCode >= 400 ? <p className="mt-1 text-[11px] text-secondary">{statusMeaning(s.statusCode)}</p> : null}
                  </li>
                ))}
              </ul>
            </Panel>
            <Panel id="latency-distribution" title="Latency distribution" description="How many requests took how long.">
              <ul aria-label="Latency distribution" className="space-y-2">
                {d.latencyDistribution.map((b) => (
                  <li key={b.fromMs} className="grid grid-cols-[5.5rem_1fr_3.5rem] items-center gap-3 text-xs">
                    <span className="tabular-nums text-secondary">
                      {b.toMs === null ? `≥ ${formatLatency(b.fromMs)}` : `< ${formatLatency(b.toMs)}`}
                    </span>
                    <div className="h-3 rounded bg-surface-container-high">
                      <div
                        className={`h-3 rounded ${latencyTone(b.fromMs) === 'neutral' ? 'bg-primary' : TONE_BAR[latencyTone(b.fromMs)]}`}
                        style={{ width: `${(b.count / maxBucket) * 100}%` }}
                      />
                    </div>
                    <span className="text-right tabular-nums text-on-surface">{formatCount(b.count)}</span>
                  </li>
                ))}
              </ul>
            </Panel>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Panel id="slowest" title="Slowest requests" description="Open one for its full detail." bodyClassName="pt-3">
              <RequestTable rows={d.slowest} label="Slowest requests" empty="No requests." />
            </Panel>
            <Panel id="recent-errors" title="Recent errors" description="The latest failed requests." bodyClassName="pt-3">
              <RequestTable rows={d.recentErrors} label="Recent errors" empty="No failed requests in this timeframe." />
            </Panel>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <Panel
              id="clients"
              title="Top clients"
              description="By client, from a hash of the IP address (the address itself is never stored)."
            >
              <Breakdown
                label="Top clients"
                empty="No clients."
                rows={d.clients.map((c) => ({ ...c, key: `client ${c.ip.slice(0, 8)}`, title: c.ip }))}
              />
            </Panel>
            <Panel id="user-agents" title="User agents" description="What is calling this endpoint.">
              <Breakdown
                label="User agents"
                empty="No user agents."
                rows={d.userAgents.map((u) => ({ ...u, key: u.userAgent || '(none)' }))}
              />
            </Panel>
            <Panel id="countries" title="Countries" description="From the client IP (needs the GeoIP database).">
              <Breakdown
                label="Countries"
                empty="No locations yet. Run npm run geoip:update and set GEOIP_DB_PATH."
                rows={regions.map((r) => ({ ...r, key: regionLabel(r.region) }))}
              />
            </Panel>
          </div>
        </>
      )}
    </PageContainer>
  );
}
