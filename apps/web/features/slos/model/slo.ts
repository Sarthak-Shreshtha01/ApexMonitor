import type { Slo, SloState } from '@/features/slos/api/slo.service';
import type { Tone } from '@/shared/ui/Page';

export const STATE_TEXT: Record<SloState, { label: string; tone: Tone }> = {
  healthy: { label: 'Healthy', tone: 'good' },
  at_risk: { label: 'At risk', tone: 'warn' },
  breached: { label: 'Breached', tone: 'bad' },
  no_data: { label: 'No data', tone: 'neutral' },
};

/** "Requests to POST /checkout are not 5xx" / "… finish within 500ms". */
export function describeSlo(slo: Pick<Slo, 'kind' | 'method' | 'endpoint' | 'thresholdMs'>, formatMs: (ms: number) => string): string {
  const scope = slo.endpoint
    ? `${slo.method ? `${slo.method} ` : ''}${slo.endpoint}`
    : slo.method
      ? `all ${slo.method} requests`
      : 'all requests';
  return slo.kind === 'availability'
    ? `${scope}: responses that are not server errors (5xx)`
    : `${scope}: responses within ${formatMs(slo.thresholdMs ?? 0)}`;
}

/**
 * What a burn rate means for the budget: 1× spends it exactly over the window, 14.4× over 1h is
 * the SRE workbook's "page now" line for a 30-day objective.
 */
export function burnTone(rate: number | null): Tone {
  if (rate === null) return 'neutral';
  return rate >= 14.4 ? 'bad' : rate >= 6 ? 'warn' : rate > 1 ? 'info' : 'good';
}

/** Allowed bad requests per 1,000 / days of budget, for the form's preview. */
export function budgetPreview(target: number, windowDays: number): { perThousand: number; downtimeMinutes: number } {
  const allowed = 1 - target / 100;
  return { perThousand: Number((allowed * 1000).toFixed(2)), downtimeMinutes: Math.round(allowed * windowDays * 24 * 60) };
}
