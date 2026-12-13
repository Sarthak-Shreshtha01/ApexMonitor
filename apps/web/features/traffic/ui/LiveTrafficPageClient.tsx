'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, Pause, Play } from 'lucide-react';
import { useLiveTraffic, type LiveConnection, type LivePulse } from '@/features/traffic/hooks/useLiveTraffic';
import { useActiveProject } from '@/features/projects/hooks/useActiveProject';
import { BUTTON, PageContainer, PageHeader, Panel, StatCard } from '@/shared/ui/Page';
import { TimeSeriesChart } from '@/shared/ui/charts/TimeSeriesChart';
import { CHART } from '@/shared/ui/charts/chartColors';
import { formatLatency, formatPercent } from '@/shared/format/metrics';
import { errorRateTone, latencyTone, TONE_TEXT_CLASS } from '@/shared/format/severity';
import { formatDateTime } from '@/shared/format/dates';
import { ROUTES } from '@/shared/routes/routes';
import { LiveTail } from './LiveTail';

const clock = (t: string | number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const formatRps = (rps: number) => (rps >= 100 ? Math.round(rps).toLocaleString('en-US') : rps >= 10 ? rps.toFixed(1) : rps.toFixed(2));

/** Re-renders every second, for "updated 3 s ago". */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  return now;
}

function ConnectionBadge({ connection, paused, receivedAt }: { connection: LiveConnection; paused: boolean; receivedAt: number | null }) {
  const now = useNow();
  const age = receivedAt ? Math.max(0, Math.round((now - receivedAt) / 1000)) : null;
  // No pulse for a while although joined: the server is not sending (or the tab slept).
  const stale = connection === 'live' && age !== null && age > 10;
  const [label, dot, tone] = paused
    ? ['Paused', 'bg-warning', 'border-warning/40 text-warning']
    : connection === 'live' && !stale
      ? ['Live', 'bg-success animate-pulse', 'border-success/30 bg-success/10 text-success']
      : connection === 'connecting'
        ? ['Connecting', 'bg-muted', 'border-outline text-secondary']
        : ['Reconnecting', 'bg-error', 'border-error/40 text-error'];
  return (
    <div className="flex items-center gap-3">
      <span className="hidden text-xs text-secondary sm:inline tabular-nums" aria-live="off">
        {age === null ? 'Waiting for data' : `Updated ${age}s ago`}
      </span>
      <span role="status" className={`inline-flex items-center gap-2 rounded-md border px-2.5 py-1 text-xs font-medium ${tone}`}>
        <span className={`h-2 w-2 rounded-full ${dot}`} aria-hidden="true" />
        {label}
      </span>
    </div>
  );
}

function LiveCharts({ pulse }: { pulse: LivePulse | null }) {
  const data = useMemo(
    () => (pulse?.series ?? []).map((p) => ({ t: p.t, values: { ok: p.requests - p.errors, errors: p.errors, avgMs: p.avgMs } })),
    [pulse?.series],
  );
  const step = pulse?.bucketSeconds ?? 5;
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <Panel id="live-requests" title="Requests" description={`Per ${step} s, last 5 minutes; failed (4xx/5xx) in red`}>
        <TimeSeriesChart
          data={data}
          kind="bar"
          integer
          height={180}
          ariaLabel={`Requests per ${step} seconds over the last 5 minutes`}
          series={[
            { key: 'ok', label: 'Successful', color: CHART.primary },
            { key: 'errors', label: 'Failed', color: CHART.error },
          ]}
          formatX={clock}
          emptyText="Waiting for the first 5 seconds of data…"
        />
      </Panel>
      <Panel id="live-latency" title="Latency" description={`Average per ${step} s; gaps without requests show as 0`}>
        <TimeSeriesChart
          data={data}
          kind="area"
          height={180}
          ariaLabel={`Average latency per ${step} seconds over the last 5 minutes`}
          series={[{ key: 'avgMs', label: 'Avg latency', color: CHART.redirect }]}
          formatX={clock}
          formatY={(v) => formatLatency(v)}
          emptyText="Waiting for the first 5 seconds of data…"
        />
      </Panel>
    </div>
  );
}

function TopEndpointsNow({ pulse }: { pulse: LivePulse | null }) {
  const rows = pulse?.topEndpoints ?? [];
  return (
    <Panel id="live-endpoints" title="Busiest endpoints" description="Last minute" bodyClassName="pb-2">
      {rows.length === 0 ? (
        <p className="px-5 pb-3 pt-2 text-sm text-secondary">No requests in the last minute.</p>
      ) : (
        <table className="mt-2 w-full table-fixed text-sm">
          <colgroup>
            <col />
            <col className="w-14" />
            <col className="w-16" />
            <col className="w-24" />
          </colgroup>
          <thead>
            <tr className="text-left text-xs text-secondary">
              <th scope="col" className="px-5 py-1.5 font-medium">
                Endpoint
              </th>
              <th scope="col" className="px-2 py-1.5 text-right font-medium">
                req/s
              </th>
              <th scope="col" className="px-2 py-1.5 text-right font-medium">
                Errors
              </th>
              <th scope="col" className="py-1.5 pl-2 pr-5 text-right font-medium">
                Avg
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-outline-variant">
            {rows.map((row) => (
              <tr key={row.endpoint}>
                <td className="px-5 py-2" title={row.endpoint}>
                  <span className="block text-[11px] font-medium text-muted">{row.endpoint.split(' ')[0]}</span>
                  <span className="block truncate font-mono text-[13px] text-on-surface">{row.endpoint.split(' ').slice(1).join(' ')}</span>
                </td>
                <td className="px-2 py-2 text-right tabular-nums text-on-surface-variant">{formatRps(row.rps)}</td>
                <td className={`px-2 py-2 text-right tabular-nums ${TONE_TEXT_CLASS[errorRateTone(row.errorRate, row.requests)]}`}>
                  {formatPercent(row.errorRate)}
                </td>
                <td className={`py-2 pl-2 pr-5 text-right tabular-nums ${TONE_TEXT_CLASS[latencyTone(row.avgMs)]}`}>
                  {formatLatency(row.avgMs)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Panel>
  );
}

function Anomalies({ insights, isLoading }: { insights: ReturnType<typeof useLiveTraffic>['insights']; isLoading: boolean }) {
  return (
    <Panel
      id="anomalies"
      title="Anomalies"
      description="p99 latency far above its 30-minute baseline"
      actions={
        <Link href={ROUTES.dashboard.insights} className="text-xs font-medium text-primary hover:underline">
          View all
        </Link>
      }
    >
      {isLoading ? <p className="text-sm text-secondary">Loading anomalies…</p> : null}
      {!isLoading && insights.length === 0 ? <p className="text-sm text-secondary">Nothing unusual detected.</p> : null}
      <ul className="space-y-2">
        {insights.slice(0, 4).map((insight) => (
          <li
            key={`${insight.id}-${insight.createdAt}`}
            className="rounded-md border border-outline-variant bg-surface-container px-3 py-2"
          >
            <p className="flex items-center gap-2 text-sm font-medium text-warning">
              <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="truncate font-mono text-[13px]">{insight.endpoint || insight.type.replaceAll('_', ' ')}</span>
            </p>
            <p className="mt-0.5 text-xs text-on-surface-variant wrap-break-word">{insight.message}</p>
            <p className="mt-0.5 text-xs text-muted">{formatDateTime(insight.createdAt)}</p>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

export function LiveTrafficPageClient() {
  const [errorsOnly, setErrorsOnly] = useState(false);
  const [paused, setPaused] = useState(false);
  const { pulse, connection, receivedAt, tailQuery, insights, insightsLoading } = useLiveTraffic({ errorsOnly, paused });
  const project = useActiveProject();

  const series = pulse?.series ?? [];
  const recent = series.slice(-24); // the last 2 minutes for the sparklines
  const bucket = pulse?.bucketSeconds ?? 5;
  const windowSec = pulse?.windowSeconds ?? 10;
  const tail = tailQuery.data?.logs ?? [];

  return (
    <PageContainer>
      <PageHeader
        title="Live Traffic"
        description={`${project?.name ?? 'No project'} · the last 5 minutes, updated every 2 seconds`}
        actions={
          <>
            <ConnectionBadge connection={connection} paused={paused} receivedAt={receivedAt} />
            <button type="button" className={BUTTON.secondary} onClick={() => setPaused((p) => !p)} aria-pressed={paused}>
              {paused ? <Play className="h-4 w-4" aria-hidden="true" /> : <Pause className="h-4 w-4" aria-hidden="true" />}
              {paused ? 'Resume' : 'Pause'}
            </button>
          </>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          label="Throughput"
          value={pulse ? `${formatRps(pulse.rps)} req/s` : '—'}
          hint={`Last ${windowSec} s`}
          spark={recent.map((p) => p.requests / bucket)}
        />
        <StatCard
          label="Error rate"
          value={pulse ? formatPercent(pulse.errorRate) : '—'}
          valueTone={pulse ? errorRateTone(pulse.errorRate, pulse.rps) : 'neutral'}
          hint={`Last ${windowSec} s, 4xx and 5xx`}
          spark={recent.map((p) => (p.requests ? (p.errors / p.requests) * 100 : 0))}
          sparkColor={CHART.error}
        />
        <StatCard
          label="Avg latency"
          value={pulse && pulse.rps > 0 ? formatLatency(pulse.avgLatencyMs) : '—'}
          valueTone={pulse && pulse.rps > 0 ? latencyTone(pulse.avgLatencyMs) : 'neutral'}
          hint={`Last ${windowSec} s`}
          spark={recent.map((p) => p.avgMs)}
          sparkColor={CHART.redirect}
        />
        <Link href={ROUTES.dashboard.alerts} className="block rounded-lg focus-visible:outline-2 focus-visible:outline-primary">
          <StatCard
            label="Alerts firing"
            value={pulse ? pulse.activeAlerts : '—'}
            valueTone={pulse && pulse.activeAlerts > 0 ? 'bad' : 'neutral'}
            hint={pulse && pulse.activeAlerts > 0 ? 'Open alerts' : 'None'}
            tone={pulse && pulse.activeAlerts > 0 ? 'bad' : 'good'}
          />
        </Link>
      </div>

      <LiveCharts pulse={pulse} />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_380px] items-start">
        <Panel
          id="live-tail"
          title="Live requests"
          description={`Newest first, refreshed every 2 s${errorsOnly ? ', failed only' : ''}`}
          bodyClassName="max-h-[520px] overflow-y-auto custom-scrollbar mt-3 border-t border-outline-variant"
          actions={
            <label className="flex items-center gap-2 text-xs text-secondary">
              <input
                type="checkbox"
                checked={errorsOnly}
                onChange={(e) => setErrorsOnly(e.target.checked)}
                className="h-3.5 w-3.5 accent-error"
              />
              Errors only
            </label>
          }
        >
          <LiveTail logs={tail} isLoading={tailQuery.isLoading} errorsOnly={errorsOnly} />
        </Panel>
        <div className="space-y-4 min-w-0">
          <TopEndpointsNow pulse={pulse} />
          <Anomalies insights={insights} isLoading={insightsLoading} />
        </div>
      </div>
    </PageContainer>
  );
}
