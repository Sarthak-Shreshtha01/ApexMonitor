import { Badge, Panel, type Tone } from '@/shared/ui/Page';

type Grade = 'Good' | 'Needs improvement' | 'Poor';

/** Google's published thresholds (good ≤ first, poor > second), in ms. */
export const VITALS = {
  ttfb: { name: 'TTFB', long: 'Time to First Byte', good: 800, poor: 1800 },
  fcp: { name: 'FCP', long: 'First Contentful Paint', good: 1800, poor: 3000 },
  lcp: { name: 'LCP', long: 'Largest Contentful Paint', good: 2500, poor: 4000 },
} as const;

export function grade(metric: keyof typeof VITALS, ms: number): Grade {
  const t = VITALS[metric];
  if (ms <= t.good) return 'Good';
  if (ms <= t.poor) return 'Needs improvement';
  return 'Poor';
}

const TONE: Record<Grade, Tone> = { Good: 'good', 'Needs improvement': 'warn', Poor: 'bad' };
const fmt = (ms: number) => (ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(2)}s`);

function Vital({ metric, ms, hasData }: { metric: keyof typeof VITALS; ms: number; hasData: boolean }) {
  const t = VITALS[metric];
  const g = hasData ? grade(metric, ms) : null;
  // The scale runs to 1.5× the "poor" threshold; the marker shows where the value falls.
  const max = t.poor * 1.5;
  const pct = (v: number) => `${Math.min(100, (v / max) * 100)}%`;
  return (
    <div className="p-5 min-w-0">
      {/* Short name and grade on one line, full name below: every card keeps the value at the same height. */}
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-medium text-on-surface">
          {t.name}
          <span className="sr-only"> ({t.long})</span>
        </h3>
        {g ? <Badge tone={TONE[g]}>{g}</Badge> : <span className="text-xs text-secondary">No data</span>}
      </div>
      <p className="mt-0.5 text-xs text-secondary truncate" aria-hidden="true">
        {t.long}
      </p>
      <p className="mt-2 text-3xl font-semibold tracking-tight text-on-surface tabular-nums">{hasData ? fmt(ms) : '—'}</p>
      <div className="relative mt-4 h-1.5 rounded-full overflow-hidden flex" aria-hidden="true">
        <div className="bg-success/60" style={{ width: pct(t.good) }} />
        <div className="bg-warning/60" style={{ width: `calc(${pct(t.poor)} - ${pct(t.good)})` }} />
        <div className="bg-error/60 flex-1" />
      </div>
      <div className="relative h-3">
        {hasData ? <span className="absolute -top-3 w-0.5 h-4 rounded bg-on-surface" style={{ left: pct(ms) }} aria-hidden="true" /> : null}
      </div>
      <p className="text-xs text-muted">
        Good ≤ {fmt(t.good)} · Poor &gt; {fmt(t.poor)}
      </p>
    </div>
  );
}

export function CoreWebVitals({ ttfbMs, fcpMs, lcpMs, hasData }: { ttfbMs: number; fcpMs: number; lcpMs: number; hasData: boolean }) {
  // With no page views there is nothing to grade: show "No data", not a green "Good" for 0 ms.
  return (
    <Panel id="web-vitals" title="Core Web Vitals" description="Average over all page views in the timeframe" bodyClassName="">
      <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-outline-variant">
        <Vital metric="ttfb" ms={ttfbMs} hasData={hasData} />
        <Vital metric="fcp" ms={fcpMs} hasData={hasData} />
        <Vital metric="lcp" ms={lcpMs} hasData={hasData} />
      </div>
    </Panel>
  );
}
