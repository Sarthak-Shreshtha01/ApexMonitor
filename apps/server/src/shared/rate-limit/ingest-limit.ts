import { config } from '@config';

/** Subscription tier of a project's owner (`subscriptions.plan_tier`); no row means FREE. */
export type PlanTier = 'FREE' | 'PRO';

/**
 * The tier in effect: PRO only while its paid period lasts (KI-7). `s` is the subscriptions
 * row's alias. Use this wherever a plan is read, so an ended subscription is FREE everywhere.
 */
export const sqlEffectiveTier = (s: string): string =>
  `CASE WHEN ${s}.plan_tier = 'PRO' AND ${s}.current_period_end > NOW() THEN 'PRO' ELSE 'FREE' END`;

/** How long to cache a tier: an hour, but a PRO tier no longer than its period has left. */
export function tierCacheSeconds(tier: string, secondsLeft: unknown): number {
  if (tier !== 'PRO' || secondsLeft === null || secondsLeft === undefined) return 3600;
  const left = Math.floor(Number(secondsLeft));
  return Number.isFinite(left) ? Math.min(3600, Math.max(1, left)) : 3600;
}

export const normalizeTier = (tier: string | null | undefined): PlanTier => (tier === 'PRO' ? 'PRO' : 'FREE');

/**
 * Ingest events per minute a project may send, by its owner's tier. The ingest path enforces this
 * and the project list reports it, so the dashboard never shows a limit that isn't the real one.
 */
export function ingestLimitForTier(tier: string | null | undefined): number {
  return normalizeTier(tier) === 'PRO' ? config.RATE_LIMIT_RPM * 10 : config.RATE_LIMIT_RPM;
}
