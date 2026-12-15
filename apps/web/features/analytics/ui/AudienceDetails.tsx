'use client';

import type { RumInsights } from '@/features/metrics/api/explorer.service';
import { formatAxisTime, formatCount, formatLatency, formatPercent, regionLabel } from '@/shared/format/metrics';
import { TONE_TEXT_CLASS } from '@/shared/format/severity';
import { fillHourly } from '@/shared/time/timeRange';
import { Panel } from '@/shared/ui/Page';
import { CHART, SERIES } from '@/shared/ui/charts/chartColors';
import { TimeSeriesChart } from '@/shared/ui/charts/TimeSeriesChart';
import { vitalTone } from './SpeedInsights';

type Timeframe = '1h' | '6h' | '24h' | '7d';
const share = (n: number, total: number) => formatPercent(total > 0 ? Number(((n / total) * 100).toFixed(1)) : 0);

function Bars({
  rows,
  label,
  total,
  mono,
}: {
  rows: { name: string; value: number; hint?: string }[];
  label: string;
  total: number;
  mono?: boolean;
}) {
  if (rows.length === 0) return <p className="text-sm text-secondary">No page views.</p>;
  const max = Math.max(...rows.map((r) => r.value), 1);
  return (
    <ul aria-label={label} className="space-y-2.5">
      {rows.map((r) => (
        <li key={r.name}>
          <div className="flex justify-between gap-3 text-sm">
            <span className={`truncate text-on-surface ${mono ? 'font-mono text-[13px]' : ''}`} title={r.name}>
              {r.name}
            </span>
            <span className="shrink-0 tabular-nums text-secondary">
              {formatCount(r.value)} · {share(r.value, total)}
              {r.hint ? <span className="text-muted"> · {r.hint}</span> : null}
            </span>
          </div>
          <div className="mt-1 h-1.5 rounded-full bg-surface-container-high" aria-hidden>
            <div className="h-1.5 rounded-full bg-primary" style={{ width: `${(r.value / max) * 100}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Countries (graph over time and table), browsers, entry and exit pages and the busiest hours. */
export function AudienceDetails({ data, timeframe }: { data: RumInsights; timeframe: Timeframe }) {
  const totalViews = data.engagement.pageViews;
  const lcpByCountry = new Map(data.countries.map((c) => [c.country, c.lcpP75]));
  const keys = [...data.countryTrend.countries, 'other'];
  const series = keys.map((k, i) => ({
    key: k,
    label: k === 'other' ? 'Other' : regionLabel(k),
    color: k === 'other' ? CHART.neutral : SERIES[i % SERIES.length],
  }));
  type Point = RumInsights['countryTrend']['points'][number];
  const empty = (bucket: string): Point => ({ bucket, ...Object.fromEntries(keys.map((k) => [k, 0])) });
  const points = timeframe === '7d' ? data.countryTrend.points : fillHourly(data.countryTrend.points, timeframe, empty);
  const chart = points.map((p) => ({ t: p.bucket, values: Object.fromEntries(keys.map((k) => [k, Number(p[k] ?? 0)])) }));
  const sessions = data.engagement.sessions;
  // Unknown locations (local traffic, no GeoIP database) are listed last, not ranked as a country.
  const countryRows = [
    ...data.audienceCountries.filter((c) => c.country !== 'XX'),
    ...data.audienceCountries.filter((c) => c.country === 'XX'),
  ];
  const maxCountryViews = Math.max(...countryRows.map((c) => c.views), 1);
  const maxHour = Math.max(...data.hourOfDay, 1);

  return (
    <div className="space-y-4">
      <Panel
        id="country-trend"
        title="Page views by country"
        description={`Per ${timeframe === '7d' ? 'day' : 'hour'}, the five busiest countries stacked; unknown locations are in Other.`}
      >
        <TimeSeriesChart
          kind="bar"
          integer
          ariaLabel="Page views by country over time"
          data={chart}
          series={series}
          formatX={(t) => formatAxisTime(t, timeframe)}
          formatY={(v) => formatCount(v)}
          emptyText="No page views in this timeframe."
        />
      </Panel>

      <Panel id="country-table" title="Countries" description="Visitors, sessions and page-load speed per country.">
        {countryRows.length === 0 ? (
          <p className="text-sm text-secondary">No page views.</p>
        ) : (
          <div className="relative overflow-x-auto">
            <table className="w-full text-left text-sm" aria-label="Countries">
              <thead className="text-xs text-secondary">
                <tr className="border-b border-outline-variant">
                  <th scope="col" className="py-2 pr-3 font-medium">
                    Country
                  </th>
                  <th scope="col" className="w-1/3 py-2 px-3 font-medium">
                    <span className="sr-only">Share</span>
                  </th>
                  <th scope="col" className="py-2 px-3 text-right font-medium">
                    Page views
                  </th>
                  <th scope="col" className="py-2 px-3 text-right font-medium">
                    Visitors
                  </th>
                  <th scope="col" className="py-2 px-3 text-right font-medium">
                    Pages / session
                  </th>
                  <th scope="col" className="py-2 pl-3 text-right font-medium">
                    LCP p75
                  </th>
                </tr>
              </thead>
              <tbody>
                {countryRows.map((c) => {
                  const lcp = lcpByCountry.get(c.country);
                  return (
                    <tr key={c.country} className="border-b border-outline-variant/60 last:border-0">
                      <td className="py-2 pr-3 text-on-surface">{regionLabel(c.country)}</td>
                      <td className="py-2 px-3">
                        <div className="h-1.5 rounded-full bg-surface-container-high" aria-hidden>
                          <div className="h-1.5 rounded-full bg-primary" style={{ width: `${(c.views / maxCountryViews) * 100}%` }} />
                        </div>
                      </td>
                      <td className="py-2 px-3 text-right tabular-nums">
                        {formatCount(c.views)} <span className="text-muted">{share(c.views, totalViews)}</span>
                      </td>
                      <td className="py-2 px-3 text-right tabular-nums">{formatCount(c.visitors)}</td>
                      <td className="py-2 px-3 text-right tabular-nums">{c.sessions > 0 ? (c.views / c.sessions).toFixed(1) : '—'}</td>
                      <td
                        className={`py-2 pl-3 text-right tabular-nums ${lcp ? TONE_TEXT_CLASS[vitalTone(lcp, data.thresholds.lcp)] : 'text-muted'}`}
                      >
                        {lcp ? formatLatency(lcp) : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Panel id="entry-pages" title="Entry pages" description="Where sessions start.">
          <Bars label="Entry pages" mono total={sessions} rows={data.entryPages.map((p) => ({ name: p.path, value: p.sessions }))} />
        </Panel>
        <Panel id="exit-pages" title="Exit pages" description="Where sessions end.">
          <Bars label="Exit pages" mono total={sessions} rows={data.exitPages.map((p) => ({ name: p.path, value: p.sessions }))} />
        </Panel>
      </div>

      <Panel id="hour-of-day" title="Busiest hours" description="Page views by hour of day (UTC) over the timeframe.">
        <ol aria-label="Page views by hour of day" className="grid grid-cols-12 gap-1 sm:grid-cols-24">
          {data.hourOfDay.map((v, h) => (
            <li key={h} className="flex flex-col items-center gap-1">
              <div
                className="h-10 w-full rounded-sm"
                style={{ backgroundColor: CHART.primary, opacity: v === 0 ? 0.06 : 0.15 + 0.85 * (v / maxHour) }}
                title={`${String(h).padStart(2, '0')}:00 UTC: ${formatCount(v)} page views`}
                aria-label={`${String(h).padStart(2, '0')}:00 UTC, ${v} page views`}
                role="img"
              />
              <span className="text-[10px] tabular-nums text-muted">{h % 3 === 0 ? String(h).padStart(2, '0') : ''}</span>
            </li>
          ))}
        </ol>
      </Panel>
    </div>
  );
}
