'use client';

import { useMemo, useState } from 'react';
import type { RumInsights, VitalBreakdown, VitalDistribution } from '@/features/metrics/api/explorer.service';
import { formatAxisTime, formatCount, formatLatency, formatPercent, regionLabel } from '@/shared/format/metrics';
import { TONE_TEXT_CLASS } from '@/shared/format/severity';
import { Panel, StatCard, type Tone } from '@/shared/ui/Page';
import { TimeSeriesChart } from '@/shared/ui/charts/TimeSeriesChart';
import { CHART } from '@/shared/ui/charts/chartColors';

type Vital = 'lcp' | 'fcp' | 'ttfb';
const VITAL_INFO: Record<Vital, { name: string; long: string; what: string }> = {
  lcp: { name: 'LCP', long: 'Largest Contentful Paint', what: 'when the main content has loaded' },
  fcp: { name: 'FCP', long: 'First Contentful Paint', what: 'when anything first appears' },
  ttfb: { name: 'TTFB', long: 'Time to First Byte', what: 'how fast the server answers' },
};

export function vitalTone(value: number, [good, poor]: [number, number]): Tone {
  if (!value) return 'neutral';
  return value <= good ? 'good' : value <= poor ? 'warn' : 'bad';
}

export function scoreTone(score: number | null): Tone {
  if (score === null) return 'neutral';
  return score >= 90 ? 'good' : score >= 50 ? 'warn' : 'bad';
}

/** Good / needs improvement / poor as one stacked bar with shares. */
function DistributionBar({ d }: { d: VitalDistribution }) {
  const share = (n: number) => (d.samples > 0 ? (n / d.samples) * 100 : 0);
  const parts = [
    { label: 'Good', n: d.good, cls: 'bg-success' },
    { label: 'Needs improvement', n: d.needsImprovement, cls: 'bg-warning' },
    { label: 'Poor', n: d.poor, cls: 'bg-error' },
  ];
  return (
    <div>
      <div className="flex h-2 overflow-hidden rounded-full bg-surface-container-high">
        {parts.map((p) =>
          p.n ? (
            <div key={p.label} className={p.cls} style={{ width: `${share(p.n)}%` }} title={`${p.label}: ${formatCount(p.n)}`} />
          ) : null,
        )}
      </div>
      <dl className="mt-2 grid grid-cols-3 gap-2 text-[11px]">
        {parts.map((p) => (
          <div key={p.label}>
            <dt className="text-secondary">{p.label}</dt>
            <dd className="tabular-nums text-on-surface">{formatPercent(Number(share(p.n).toFixed(1)))}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function BreakdownTable({
  rows,
  label,
  keyLabel,
  thresholds,
  extra,
}: {
  rows: (VitalBreakdown & { key: string; extra?: string })[];
  label: string;
  keyLabel: string;
  thresholds: RumInsights['thresholds'];
  extra?: string;
}) {
  if (rows.length === 0) return <p className="px-5 pb-5 text-sm text-secondary">No samples in this timeframe.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm" aria-label={label}>
        <thead>
          <tr className="border-y border-outline-variant text-xs text-secondary">
            <th scope="col" className="px-5 py-2 font-medium">
              {keyLabel}
            </th>
            {extra ? (
              <th scope="col" className="hidden sm:table-cell px-3 py-2 text-right font-medium">
                {extra}
              </th>
            ) : null}
            <th scope="col" className="px-3 py-2 text-right font-medium">
              LCP p75
            </th>
            <th scope="col" className="hidden md:table-cell px-3 py-2 text-right font-medium">
              FCP p75
            </th>
            <th scope="col" className="hidden md:table-cell px-3 py-2 text-right font-medium">
              TTFB p75
            </th>
            <th scope="col" className="px-5 py-2 text-right font-medium">
              Poor LCP
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-outline-variant">
          {rows.map((r) => (
            <tr key={r.key} className="hover:bg-surface-container">
              <td className="max-w-0 w-full truncate px-5 py-2 font-mono text-[13px] text-on-surface" title={r.key}>
                {r.key}
              </td>
              {extra ? <td className="hidden sm:table-cell px-3 py-2 text-right tabular-nums text-secondary">{r.extra}</td> : null}
              <td className={`px-3 py-2 text-right tabular-nums ${TONE_TEXT_CLASS[vitalTone(r.lcpP75, thresholds.lcp)]}`}>
                {formatLatency(r.lcpP75)}
              </td>
              <td
                className={`hidden md:table-cell px-3 py-2 text-right tabular-nums ${TONE_TEXT_CLASS[vitalTone(r.fcpP75, thresholds.fcp)]}`}
              >
                {formatLatency(r.fcpP75)}
              </td>
              <td
                className={`hidden md:table-cell px-3 py-2 text-right tabular-nums ${TONE_TEXT_CLASS[vitalTone(r.ttfbP75, thresholds.ttfb)]}`}
              >
                {formatLatency(r.ttfbP75)}
              </td>
              <td className="px-5 py-2 text-right tabular-nums text-secondary">{formatPercent(r.poorLcpShare)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Speed Insights: p75 Core Web Vitals from real visitors, overall, over time and per route/device/country. */
export function SpeedInsights({ data, timeframe }: { data: RumInsights; timeframe: string }) {
  const [sortRoutes, setSortRoutes] = useState<'views' | 'lcp'>('views');
  const routes = useMemo(
    () =>
      [...data.routes]
        .sort((a, b) => (sortRoutes === 'views' ? b.views - a.views : b.lcpP75 - a.lcpP75))
        .map((r) => ({ ...r, key: r.path, extra: formatCount(r.views) })),
    [data.routes, sortRoutes],
  );
  const totalSamples = data.vitals.lcp.samples;
  const trend = data.trend.map((t) => ({ t: t.bucket, values: { lcp: t.lcp, fcp: t.fcp, ttfb: t.ttfb } }));

  if (totalSamples === 0) {
    return (
      <Panel>
        <p className="text-sm text-secondary">
          No Web Vitals samples in the last {timeframe}. The browser SDK reports them after each page load.
        </p>
      </Panel>
    );
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
        <StatCard
          label="Experience score"
          value={data.score ?? '—'}
          valueTone={scoreTone(data.score)}
          hint={`from ${formatCount(totalSamples)} page loads · 90+ is good`}
        />
        {(['lcp', 'fcp', 'ttfb'] as Vital[]).map((v) => (
          <section
            key={v}
            aria-label={`${VITAL_INFO[v].name} p75`}
            className="rounded-lg border border-outline-variant bg-surface px-4 pt-3.5 pb-3"
          >
            <div className="flex items-baseline justify-between gap-2">
              <p className="text-xs font-medium text-secondary">
                {VITAL_INFO[v].name} <span className="text-muted">p75</span>
              </p>
              <p className="text-[11px] text-muted">good ≤ {formatLatency(data.thresholds[v][0])}</p>
            </div>
            <p
              className={`mt-1.5 text-2xl font-semibold tabular-nums ${TONE_TEXT_CLASS[vitalTone(data.vitals[v].p75, data.thresholds[v])]}`}
            >
              {formatLatency(data.vitals[v].p75)}
            </p>
            <p className="mb-2 text-[11px] text-secondary">
              {VITAL_INFO[v].long}: {VITAL_INFO[v].what}
            </p>
            <DistributionBar d={data.vitals[v]} />
          </section>
        ))}
      </div>

      <Panel
        id="vitals-trend"
        title="p75 over time"
        description={`75th percentile per ${timeframe === '7d' ? 'day' : 'hour'}: three in four page loads were at least this fast.`}
      >
        <TimeSeriesChart
          kind="line"
          ariaLabel="p75 Web Vitals over time"
          data={trend}
          series={[
            { key: 'lcp', label: 'LCP', color: CHART.primary },
            { key: 'fcp', label: 'FCP', color: CHART.success },
            { key: 'ttfb', label: 'TTFB', color: CHART.warning },
          ]}
          formatX={(t) => formatAxisTime(t, timeframe)}
          formatY={(v) => formatLatency(v)}
        />
      </Panel>

      <Panel
        id="routes"
        title="Routes"
        description="Where real visitors wait longest. Poor LCP is the share of loads over 4s."
        bodyClassName="pt-3"
        actions={
          <div role="group" aria-label="Sort routes" className="flex gap-1">
            {(['views', 'lcp'] as const).map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={sortRoutes === k}
                onClick={() => setSortRoutes(k)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium ${sortRoutes === k ? 'bg-primary/15 text-on-surface ring-1 ring-primary/40' : 'text-secondary hover:text-on-surface'}`}
              >
                {k === 'views' ? 'Most viewed' : 'Slowest'}
              </button>
            ))}
          </div>
        }
      >
        <BreakdownTable rows={routes} label="Routes" keyLabel="Route" extra="Views" thresholds={data.thresholds} />
      </Panel>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Panel id="vitals-devices" title="By device" description="Phones on mobile networks are usually slower." bodyClassName="pt-3">
          <BreakdownTable
            rows={data.devices.map((d) => ({ ...d, key: d.device, extra: formatCount(d.samples) }))}
            label="Web Vitals by device"
            keyLabel="Device"
            extra="Loads"
            thresholds={data.thresholds}
          />
        </Panel>
        <Panel id="vitals-countries" title="By country" description="Distance to your servers shows up in TTFB." bodyClassName="pt-3">
          <BreakdownTable
            rows={data.countries.map((c) => ({ ...c, key: regionLabel(c.country), extra: formatCount(c.samples) }))}
            label="Web Vitals by country"
            keyLabel="Country"
            extra="Loads"
            thresholds={data.thresholds}
          />
        </Panel>
      </div>
      <p className="text-xs text-secondary">
        Computed from individual page loads, which are kept {data.rawRetentionDays} days. Experience score: per vital, good loads count
        fully and needs-improvement half; LCP weighs 50%, FCP and TTFB 25% each.
      </p>
    </div>
  );
}
