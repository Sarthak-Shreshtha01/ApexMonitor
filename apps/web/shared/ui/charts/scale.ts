/**
 * Axis ticks a person can read: 0 and evenly spaced round numbers (1, 2, 2.5 or 5 × 10ⁿ)
 * whose last tick is at least `max`. A chart's top is that last tick, so every height on the
 * chart can be read against a labelled value. Pass `integer` for counts.
 */
export function niceTicks(max: number, count = 4, integer = false): number[] {
  if (!Number.isFinite(max) || max <= 0) return [0, 1];
  const rough = max / count;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  let step = [1, 2, 2.5, 5, 10].map((m) => m * magnitude).find((s) => s * count >= max) ?? 10 * magnitude;
  // Counts: whole steps only (no "0.5 requests"), and 2.5 × 10ⁿ only from 25 up.
  if (integer) step = step < 1 ? 1 : step === 2.5 ? 3 : step;
  const ticks: number[] = [];
  for (let v = 0; v < max + step * 1e-9; v += step) ticks.push(Number(v.toPrecision(12)));
  if (ticks[ticks.length - 1] < max) ticks.push(Number((ticks[ticks.length - 1] + step).toPrecision(12)));
  return ticks;
}

/** A compact count for axes and tiles: 950, 1.2k, 3.4M. */
export function formatCompact(value: number): string {
  if (!Number.isFinite(value)) return '—';
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `${Number((value / 1_000_000).toFixed(abs >= 10_000_000 ? 0 : 1))}M`;
  if (abs >= 1_000) return `${Number((value / 1_000).toFixed(abs >= 10_000 ? 0 : 1))}k`;
  return `${Number(value.toFixed(value % 1 === 0 ? 0 : 1))}`;
}
