import { config } from '@config';

/** Subscription tier of a project's owner (`subscriptions.plan_tier`); no row means FREE. */
export type PlanTier = 'FREE' | 'PRO';

export const normalizeTier = (tier: string | null | undefined): PlanTier => (tier === 'PRO' ? 'PRO' : 'FREE');

/**
 * Ingest events per minute a project may send, by its owner's tier. The ingest path enforces this
 * and the project list reports it, so the dashboard never shows a limit that isn't the real one.
 */
export function ingestLimitForTier(tier: string | null | undefined): number {
  return normalizeTier(tier) === 'PRO' ? config.RATE_LIMIT_RPM * 10 : config.RATE_LIMIT_RPM;
}
