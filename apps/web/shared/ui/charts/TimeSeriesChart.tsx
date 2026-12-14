'use client';

import { ReactNode, useEffect, useId, useRef, useState } from 'react';
import { axisLabelIndexes } from '@/shared/format/metrics';
import { formatCompact, niceTicks } from './scale';

export interface ChartSeries {
  key: string;
  label: string;
  /** A hex colour from `CHART` (SVG can't use Tailwind classes). */
  color: string;
}

export interface ChartPoint {
  t: string | number;
  values: Record<string, number>;
}

interface Props {
  data: ChartPoint[];
  series: ChartSeries[];
  /** `bar` stacks the series in each interval; `line` and `area` draw one shape per series on the same axis. */
  kind: 'bar' | 'line' | 'area';
  ariaLabel: string;
  formatX: (t: ChartPoint['t']) => string;
  formatY?: (value: number) => string;
  /** Extra tooltip rows below the series values, e.g. an error rate. */
  tooltipExtra?: (point: ChartPoint) => { label: string; value: string }[];
  /** The values are counts: whole-number ticks only. */
  integer?: boolean;
  /** Plot height in px. */
  height?: number;
  emptyText?: string;
  /** Rendered above the plot, right-aligned with the legend. */
  legendExtra?: ReactNode;
}

/**
 * A time series on one labelled y-axis. Every series shares the scale, so heights are
 * comparable and readable against the tick labels (no hidden second axis).
 */
export function TimeSeriesChart({
  data,
  series,
  kind,
  ariaLabel,
  formatX,
  formatY = formatCompact,
  tooltipExtra,
  height = 220,
  emptyText = 'No data in this timeframe.',
  legendExtra,
  integer = false,
}: Props) {
  const gradientId = useId().replace(/:/g, '');
  const [hovered, setHovered] = useState<number | null>(null);
  // As many x labels as fit the chart's width (about 110px each), so they never overlap.
  const axisRef = useRef<HTMLDivElement>(null);
  const [axisWidth, setAxisWidth] = useState(0);
  useEffect(() => {
    const el = axisRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => setAxisWidth(entry.contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const totals = data.map((p) =>
    kind === 'bar' ? series.reduce((sum, s) => sum + (p.values[s.key] ?? 0), 0) : Math.max(0, ...series.map((s) => p.values[s.key] ?? 0)),
  );
  const ticks = niceTicks(Math.max(0, ...totals), 4, integer);
  const top = ticks[ticks.length - 1];
  const n = data.length;
  // Each interval is 10 units wide; bars fill 70% of it.
  const width = Math.max(n, 1) * 10;
  const y = (v: number) => height - (v / top) * height;
  const xMid = (i: number) => i * 10 + 5;

  const active = hovered !== null ? data[hovered] : null;
  const activeLeft = hovered !== null ? ((hovered + 0.5) / n) * 100 : 0;

  return (
    <figure className="w-full" aria-label={ariaLabel}>
      <figcaption className="flex flex-wrap items-center justify-end gap-x-4 gap-y-1 mb-3 text-xs text-secondary">
        {series.map((s) => (
          <span key={s.key} className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm" style={{ background: s.color }} aria-hidden="true" />
            {s.label}
          </span>
        ))}
        {legendExtra}
      </figcaption>

      {n === 0 ? (
        <div
          className="grid place-items-center text-sm text-secondary border border-dashed border-outline-variant rounded-lg"
          style={{ height }}
        >
          {emptyText}
        </div>
      ) : (
        <div className="flex gap-2">
          {/* y-axis */}
          <div className="relative w-10 shrink-0 text-[11px] text-muted tabular-nums" style={{ height }} aria-hidden="true">
            {ticks.map((tick) => (
              <span key={tick} className="absolute right-0 -translate-y-1/2 leading-none" style={{ top: `${100 - (tick / top) * 100}%` }}>
                {formatY(tick)}
              </span>
            ))}
          </div>

          <div className="relative flex-1 min-w-0">
            <div className="relative" style={{ height }} onMouseLeave={() => setHovered(null)}>
              {ticks.map((tick) => (
                <div
                  key={tick}
                  className={`absolute inset-x-0 border-t ${tick === 0 ? 'border-outline' : 'border-outline-variant/70 border-dashed'}`}
                  style={{ top: `${100 - (tick / top) * 100}%` }}
                  aria-hidden="true"
                />
              ))}

              <svg
                className="absolute inset-0 w-full h-full"
                viewBox={`0 0 ${width} ${height}`}
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                <defs>
                  {series.map((s) => (
                    <linearGradient key={s.key} id={`${gradientId}-${s.key}`} x1="0" x2="0" y1="0" y2="1">
                      <stop offset="0%" stopColor={s.color} stopOpacity="0.28" />
                      <stop offset="100%" stopColor={s.color} stopOpacity="0" />
                    </linearGradient>
                  ))}
                </defs>

                {kind === 'bar'
                  ? data.map((p, i) => {
                      let base = 0;
                      return series.map((s) => {
                        const v = p.values[s.key] ?? 0;
                        const y0 = y(base);
                        base += v;
                        const y1 = y(base);
                        return (
                          <rect
                            key={`${i}-${s.key}`}
                            x={i * 10 + 1.5}
                            width={7}
                            y={y1}
                            height={Math.max(0, y0 - y1)}
                            fill={s.color}
                            opacity={hovered === null || hovered === i ? 1 : 0.55}
                          />
                        );
                      });
                    })
                  : series.map((s) => {
                      const pts = data.map((p, i) => `${xMid(i)},${y(p.values[s.key] ?? 0)}`);
                      const line = `M ${pts.join(' L ')}`;
                      return (
                        <g key={s.key}>
                          {kind === 'area' && (
                            <path d={`${line} L ${xMid(n - 1)},${height} L ${xMid(0)},${height} Z`} fill={`url(#${gradientId}-${s.key})`} />
                          )}
                          <path
                            d={line}
                            fill="none"
                            stroke={s.color}
                            strokeWidth={2}
                            vectorEffect="non-scaling-stroke"
                            strokeLinejoin="round"
                          />
                        </g>
                      );
                    })}
              </svg>

              {active && (
                <>
                  <div className="absolute top-0 bottom-0 w-px bg-on-surface/30 pointer-events-none" style={{ left: `${activeLeft}%` }} />
                  <div
                    aria-hidden="true"
                    className="absolute top-1 z-20 min-w-36 rounded-md border border-outline bg-surface-container-high px-3 py-2 text-xs shadow-lg pointer-events-none"
                    style={activeLeft > 60 ? { right: `${100 - activeLeft + 1}%` } : { left: `${activeLeft + 1}%` }}
                  >
                    <div className="text-secondary mb-1">{formatX(active.t)}</div>
                    {series.map((s) => (
                      <div key={s.key} className="flex items-center justify-between gap-4">
                        <span className="inline-flex items-center gap-1.5 text-on-surface-variant">
                          <span className="w-2 h-2 rounded-sm" style={{ background: s.color }} />
                          {s.label}
                        </span>
                        <span className="font-medium text-on-surface tabular-nums">{formatY(active.values[s.key] ?? 0)}</span>
                      </div>
                    ))}
                    {tooltipExtra?.(active).map((row) => (
                      <div key={row.label} className="flex items-center justify-between gap-4 text-on-surface-variant">
                        <span>{row.label}</span>
                        <span className="font-medium text-on-surface tabular-nums">{row.value}</span>
                      </div>
                    ))}
                  </div>
                </>
              )}

              {/* One focusable column per interval: hover and keyboard both show the tooltip. */}
              <div className="absolute inset-0 grid" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}>
                {data.map((p, i) => (
                  <button
                    key={String(p.t)}
                    type="button"
                    className="h-full w-full focus:outline-none focus-visible:bg-primary/10"
                    aria-label={`${formatX(p.t)}: ${series.map((s) => `${s.label} ${formatY(p.values[s.key] ?? 0)}`).join(', ')}`}
                    onMouseEnter={() => setHovered(i)}
                    onFocus={() => setHovered(i)}
                    onBlur={() => setHovered(null)}
                  />
                ))}
              </div>
            </div>

            {/* x-axis: labels spread over the whole series */}
            <div ref={axisRef} className="relative h-5 mt-2 text-[11px] text-muted tabular-nums" aria-hidden="true">
              {axisLabelIndexes(n, Math.min(axisWidth > 0 ? Math.max(2, Math.floor(axisWidth / 110)) : 4, 6, n)).map((i, k, all) => (
                <span
                  key={i}
                  className="absolute whitespace-nowrap"
                  style={
                    k === 0 && all.length > 1
                      ? { left: 0 }
                      : k === all.length - 1 && all.length > 1
                        ? { right: 0 }
                        : { left: `${((i + 0.5) / n) * 100}%`, transform: 'translateX(-50%)' }
                  }
                >
                  {formatX(data[i].t)}
                </span>
              ))}
            </div>
          </div>
        </div>
      )}
    </figure>
  );
}
