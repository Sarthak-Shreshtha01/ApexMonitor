'use client';

import { useMemo } from 'react';
import type { LatencyHeatmap as Heatmap } from '@/features/metrics/api/explorer.service';
import { formatAxisTime, formatCount, formatLatency } from '@/shared/format/metrics';

/** "< 250ms" / "≥ 10.0s" labels for the heatmap's bands (one more than `bandsMs`, the last open). */
export function bandLabels(bandsMs: number[]): string[] {
  return [...bandsMs.map((b) => `≤ ${formatLatency(b)}`), `> ${formatLatency(bandsMs.at(-1) ?? 0)}`];
}

/**
 * Hours across, latency bands down (fast at the bottom), colour = requests in that cell on a log
 * scale, so a few slow requests still show. Slow bands are tinted amber and red.
 */
export function LatencyHeatmap({ data, timeframe }: { data: Heatmap; timeframe: string }) {
  const labels = useMemo(() => bandLabels(data.bandsMs), [data.bandsMs]);
  const max = Math.max(1, ...data.hours.flatMap((h) => h.counts));
  const rows = labels.map((label, band) => ({ label, band })).reverse();
  const tint = (band: number) => (band >= 8 ? '255, 97, 102' : band >= 6 ? '245, 165, 36' : '82, 168, 255');
  const every = Math.max(1, Math.ceil(data.hours.length / 8));

  if (data.hours.length === 0) return <p className="text-sm text-secondary">No requests in this timeframe.</p>;
  return (
    <figure>
      <div
        role="img"
        aria-label={`Latency heatmap: requests per hour in ${labels.length} latency bands, last ${timeframe}`}
        className="grid gap-[2px]"
        style={{ gridTemplateColumns: `5rem repeat(${data.hours.length}, minmax(0, 1fr))` }}
      >
        {rows.map(({ label, band }) => (
          <div key={label} className="contents">
            <div className="pr-2 text-right text-[10px] leading-4 tabular-nums text-muted">{label}</div>
            {data.hours.map((h) => {
              const n = h.counts[band] ?? 0;
              const alpha = n === 0 ? 0 : 0.12 + 0.88 * (Math.log1p(n) / Math.log1p(max));
              return (
                <div
                  key={h.bucket}
                  title={`${formatAxisTime(h.bucket, timeframe)} · ${label}: ${formatCount(n)} requests`}
                  className="h-4 rounded-[2px] bg-surface-container"
                  style={n ? { backgroundColor: `rgba(${tint(band)}, ${alpha.toFixed(3)})` } : undefined}
                />
              );
            })}
          </div>
        ))}
        <div />
        {data.hours.map((h, i) => (
          <div key={h.bucket} className="mt-1 overflow-visible whitespace-nowrap text-[10px] text-muted">
            {i % every === 0 ? formatAxisTime(h.bucket, timeframe) : ''}
          </div>
        ))}
      </div>
      <figcaption className="mt-3 flex flex-wrap items-center gap-3 text-[11px] text-secondary">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm" style={{ background: 'rgba(82,168,255,.8)' }} /> fast
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm" style={{ background: 'rgba(245,165,36,.8)' }} /> slow (over 500ms)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm" style={{ background: 'rgba(255,97,102,.8)' }} /> very slow (over 2.5s)
        </span>
        <span>Darker = more requests (log scale). Band edges are accurate to about 10%.</span>
      </figcaption>
    </figure>
  );
}
