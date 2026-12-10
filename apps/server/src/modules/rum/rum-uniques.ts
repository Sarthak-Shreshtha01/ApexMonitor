import type Redis from 'ioredis';

/**
 * Distinct visitors and sessions per project and UTC hour, as Redis HyperLogLogs. Merging the
 * hours of a timeframe (PFCOUNT over several keys) gives a true distinct count: summing the
 * per-row counts in `hourly_rum_metrics` counted one visitor once per page, browser and hour.
 */
export const RUM_UNIQUES_TTL_SECONDS = 60 * 60 * 24 * 8;
const MAX_HOURS = 24 * 8;

export type UniqueKind = 'visitors' | 'sessions';

export function projectHourUniquesKey(projectId: string, hourBucketIso: string, kind: UniqueKind): string {
  return `rum:hll:project:${projectId}:${hourBucketIso}:${kind}`;
}

/** UTC hour buckets (ISO) that start at or after `from` and at or before `to`, as `hour_bucket >= from` selects them. */
export function hourBucketsSince(from: Date, to: Date): string[] {
  const first = new Date(from);
  if (first.getUTCMinutes() || first.getUTCSeconds() || first.getUTCMilliseconds()) {
    first.setUTCHours(first.getUTCHours() + 1, 0, 0, 0);
  }
  const hours: string[] = [];
  for (let t = first.getTime(); t <= to.getTime() && hours.length <= MAX_HOURS; t += 3_600_000) {
    hours.push(new Date(t).toISOString());
  }
  return hours;
}

/** Distinct visitors and sessions in the window, or null when it is longer than the keys are kept. */
export async function countProjectUniques(
  redis: Pick<Redis, 'pfcount'>,
  projectId: string,
  from: Date,
  to: Date,
): Promise<{ visitors: number; sessions: number } | null> {
  const hours = hourBucketsSince(from, to);
  if (hours.length === 0) return { visitors: 0, sessions: 0 };
  if (hours.length > MAX_HOURS) return null;
  const [visitors, sessions] = await Promise.all([
    redis.pfcount(...hours.map((hour) => projectHourUniquesKey(projectId, hour, 'visitors'))),
    redis.pfcount(...hours.map((hour) => projectHourUniquesKey(projectId, hour, 'sessions'))),
  ]);
  return { visitors, sessions };
}
