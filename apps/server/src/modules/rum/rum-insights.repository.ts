import type { PipelineStage } from 'mongoose';
import { RUM_RAW_EVENT_RETENTION_DAYS } from '@shared/constants/retention';
import { windowStart } from '@shared/utils/time-window';
import { RumRawEvent } from './rum.schema';

export const RUM_INSIGHT_HOURS = { '1h': 1, '6h': 6, '24h': 24, '7d': 168 } as const;
export type RumInsightTimeframe = keyof typeof RUM_INSIGHT_HOURS;

/** Core Web Vitals thresholds (ms): good at or below the first, poor above the second. */
export const VITAL_THRESHOLDS = {
  lcp: [2500, 4000],
  fcp: [1800, 3000],
  ttfb: [800, 1800],
} as const;
type Vital = keyof typeof VITAL_THRESHOLDS;
const VITALS = Object.keys(VITAL_THRESHOLDS) as Vital[];
const FIELD: Record<Vital, string> = { lcp: '$lcpMs', fcp: '$fcpMs', ttfb: '$ttfbMs' };
/** Weights of the experience score (LCP counts most, as in Lighthouse). */
export const SCORE_WEIGHTS: Record<Vital, number> = { lcp: 0.5, fcp: 0.25, ttfb: 0.25 };

const MAX_TIME_MS = 10_000;
const p75 = (field: string) => ({ $percentile: { input: field, p: [0.75], method: 'approximate' as const } });
const isNum = (field: string) => ({ $isNumber: field });
/** 1 when the metric is present and within [lo, hi] (hi null = open), else 0. */
const within = (field: string, lo: number | null, hi: number | null) => ({
  $cond: [
    {
      $and: [isNum(field), ...(lo === null ? [] : [{ $gt: [field, lo] }]), ...(hi === null ? [] : [{ $lte: [field, hi] }])],
    },
    1,
    0,
  ],
});
const first = (v: unknown) => (Array.isArray(v) ? Number(v[0] ?? 0) : Number(v ?? 0));
const round = (n: unknown) => Math.round(Number(n ?? 0));
const pct = (part: number, whole: number) => (whole > 0 ? Number(((part / whole) * 100).toFixed(1)) : 0);

interface Distribution {
  p75: number;
  samples: number;
  good: number;
  needsImprovement: number;
  poor: number;
}

function vitalGroup(): PipelineStage.Group['$group'] {
  const out: Record<string, unknown> = { _id: null, samples: { $sum: 1 } };
  for (const v of VITALS) {
    const [good, poor] = VITAL_THRESHOLDS[v];
    out[`${v}P75`] = p75(FIELD[v]);
    out[`${v}N`] = { $sum: { $cond: [isNum(FIELD[v]), 1, 0] } };
    out[`${v}Good`] = { $sum: within(FIELD[v], null, good) };
    out[`${v}Poor`] = { $sum: within(FIELD[v], poor, null) };
  }
  return out as PipelineStage.Group['$group'];
}

function toDistribution(row: Record<string, unknown> | undefined, v: Vital): Distribution {
  const samples = Number(row?.[`${v}N`] ?? 0);
  const good = Number(row?.[`${v}Good`] ?? 0);
  const poor = Number(row?.[`${v}Poor`] ?? 0);
  return { p75: round(first(row?.[`${v}P75`])), samples, good, needsImprovement: Math.max(0, samples - good - poor), poor };
}

/**
 * 0–100: for each vital, good loads count fully and needs-improvement half, weighted by
 * SCORE_WEIGHTS. Null without samples.
 */
export function experienceScore(d: Record<Vital, Distribution>): number | null {
  let weight = 0;
  let score = 0;
  for (const v of VITALS) {
    if (d[v].samples === 0) continue;
    weight += SCORE_WEIGHTS[v];
    score += SCORE_WEIGHTS[v] * ((d[v].good + d[v].needsImprovement / 2) / d[v].samples);
  }
  return weight === 0 ? null : Math.round((score / weight) * 100);
}

interface Engagement {
  pageViews: number;
  visitors: number;
  sessions: number;
  bounceRate: number;
  pagesPerSession: number;
  medianSessionSeconds: number;
}

const COUNTRY_TREND_SERIES = 5;

/**
 * Page views per bin for the busiest `top` countries, everything else (and unknown locations) as "other". Bins come back
 * oldest first; only bins with views are present (the chart fills the gaps).
 */
export function countryTrend(rows: Record<string, any>[], top: number) {
  const totals = new Map<string, number>();
  for (const r of rows) totals.set(String(r._id.c ?? 'XX'), (totals.get(String(r._id.c ?? 'XX')) ?? 0) + Number(r.views));
  // `XX` (no location known) is not a country: it never takes a named series.
  const countries = [...totals.entries()]
    .filter(([c]) => c !== 'XX')
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, top)
    .map(([c]) => c);
  const keep = new Set(countries);
  const bins = new Map<string, Record<string, number>>();
  for (const r of rows) {
    const bucket = new Date(r._id.b).toISOString();
    const c = String(r._id.c ?? 'XX');
    const row = bins.get(bucket) ?? Object.fromEntries([...countries, 'other'].map((k) => [k, 0]));
    row[keep.has(c) ? c : 'other'] += Number(r.views);
    bins.set(bucket, row);
  }
  return {
    countries,
    points: [...bins.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([bucket, counts]) => ({ bucket, ...counts })),
  };
}

/**
 * Speed Insights and engagement for the Web analytics page, from the raw browser events (kept
 * RUM_RAW_EVENT_RETENTION_DAYS): p75 vitals with good / needs-improvement / poor shares, an
 * experience score, per route, device and country, a p75 trend, bounce rate and session length,
 * and the same engagement for the window before when it is still retained.
 */
export class RumInsightsRepository {
  async get(q: { projectId: string; timeframe: RumInsightTimeframe }) {
    const hours = RUM_INSIGHT_HOURS[q.timeframe];
    const from = windowStart(hours);
    const hasPrevious = 2 * hours <= RUM_RAW_EVENT_RETENTION_DAYS * 24;
    const since = hasPrevious ? windowStart(2 * hours) : from;
    const binHours = hours <= 24 ? 1 : 24;
    const cur = { timestamp: { $gte: from } };
    const vitalsOnly = { $match: { ...cur, type: 'web_vital' } };
    const pageViewsNow = { $match: { ...cur, type: 'page_view' } };
    const byP75 = (key: unknown, limit: number): PipelineStage.FacetPipelineStage[] => [
      vitalsOnly,
      {
        $group: {
          _id: key,
          samples: { $sum: 1 },
          lcpP75: p75('$lcpMs'),
          fcpP75: p75('$fcpMs'),
          ttfbP75: p75('$ttfbMs'),
          lcpPoor: { $sum: within('$lcpMs', VITAL_THRESHOLDS.lcp[1], null) },
        },
      },
      { $sort: { samples: -1, _id: 1 } },
      { $limit: limit },
    ];

    const [facets] = await RumRawEvent.aggregate<Record<string, Record<string, unknown>[]>>([
      { $match: { projectId: q.projectId, timestamp: { $gte: since } } },
      { $addFields: { current: { $gte: ['$timestamp', from] } } },
      {
        $facet: {
          vitals: [vitalsOnly, { $group: vitalGroup() }],
          trend: [
            vitalsOnly,
            {
              $group: {
                _id: { $dateTrunc: { date: '$timestamp', unit: 'hour', binSize: binHours, timezone: 'UTC' } },
                lcp: p75('$lcpMs'),
                fcp: p75('$fcpMs'),
                ttfb: p75('$ttfbMs'),
                samples: { $sum: 1 },
              },
            },
            { $sort: { _id: 1 } },
          ],
          routes: byP75('$path', 25),
          routeViews: [{ $match: { ...cur, type: 'page_view' } }, { $group: { _id: '$path', views: { $sum: 1 } } }],
          devices: byP75('$deviceType', 6),
          countries: byP75('$countryCode', 12),
          os: [
            { $match: { ...cur, type: 'page_view' } },
            { $group: { _id: '$osName', views: { $sum: 1 } } },
            { $sort: { views: -1, _id: 1 } },
            { $limit: 8 },
          ],
          sessions: [
            { $match: { type: 'page_view' } },
            {
              $group: {
                _id: { current: '$current', s: '$sessionHash' },
                views: { $sum: 1 },
                firstAt: { $min: '$timestamp' },
                lastAt: { $max: '$timestamp' },
              },
            },
            {
              $group: {
                _id: '$_id.current',
                sessions: { $sum: 1 },
                pageViews: { $sum: '$views' },
                bounces: { $sum: { $cond: [{ $eq: ['$views', 1] }, 1, 0] } },
                // Median, not mean: one tab left open all day would swamp the average.
                durationMs: { $median: { input: { $subtract: ['$lastAt', '$firstAt'] }, method: 'approximate' as const } },
              },
            },
          ],
          audienceCountries: [
            pageViewsNow,
            {
              $group: {
                _id: '$countryCode',
                views: { $sum: 1 },
                visitors: { $addToSet: '$visitorHash' },
                sessions: { $addToSet: '$sessionHash' },
              },
            },
            { $project: { views: 1, visitors: { $size: '$visitors' }, sessions: { $size: '$sessions' } } },
            { $sort: { views: -1, _id: 1 } },
            { $limit: 20 },
          ],
          countryTrend: [
            pageViewsNow,
            {
              $group: {
                _id: { b: { $dateTrunc: { date: '$timestamp', unit: 'hour', binSize: binHours, timezone: 'UTC' } }, c: '$countryCode' },
                views: { $sum: 1 },
              },
            },
          ],
          entryPages: [
            pageViewsNow,
            { $sort: { timestamp: 1 } },
            { $group: { _id: '$sessionHash', path: { $first: '$path' } } },
            { $group: { _id: '$path', sessions: { $sum: 1 } } },
            { $sort: { sessions: -1, _id: 1 } },
            { $limit: 10 },
          ],
          exitPages: [
            pageViewsNow,
            { $sort: { timestamp: 1 } },
            { $group: { _id: '$sessionHash', path: { $last: '$path' } } },
            { $group: { _id: '$path', sessions: { $sum: 1 } } },
            { $sort: { sessions: -1, _id: 1 } },
            { $limit: 10 },
          ],
          hourOfDay: [pageViewsNow, { $group: { _id: { $hour: { date: '$timestamp', timezone: 'UTC' } }, views: { $sum: 1 } } }],
          visitors: [
            { $match: { type: 'page_view' } },
            { $group: { _id: { current: '$current', v: '$visitorHash' } } },
            { $group: { _id: '$_id.current', visitors: { $sum: 1 } } },
          ],
        },
      },
    ]).option({ maxTimeMS: MAX_TIME_MS });

    const vitalsRow = facets?.vitals?.[0];
    const vitals = Object.fromEntries(VITALS.map((v) => [v, toDistribution(vitalsRow, v)])) as Record<Vital, Distribution>;
    const engagement = (current: boolean): Engagement => {
      const s = (facets?.sessions ?? []).find((r) => r._id === current);
      const v = (facets?.visitors ?? []).find((r) => r._id === current);
      const sessions = Number(s?.sessions ?? 0);
      return {
        pageViews: Number(s?.pageViews ?? 0),
        visitors: Number(v?.visitors ?? 0),
        sessions,
        bounceRate: pct(Number(s?.bounces ?? 0), sessions),
        pagesPerSession: sessions > 0 ? Number((Number(s?.pageViews ?? 0) / sessions).toFixed(2)) : 0,
        medianSessionSeconds: Math.round(Number(s?.durationMs ?? 0) / 1000),
      };
    };
    const views = new Map((facets?.routeViews ?? []).map((r) => [String(r._id), Number(r.views)]));
    const breakdown = (rows: Record<string, unknown>[] | undefined, key: string) =>
      (rows ?? []).map((r) => ({
        [key]: String(r._id ?? 'unknown'),
        samples: Number(r.samples),
        lcpP75: round(first(r.lcpP75)),
        fcpP75: round(first(r.fcpP75)),
        ttfbP75: round(first(r.ttfbP75)),
        poorLcpShare: pct(Number(r.lcpPoor ?? 0), Number(r.samples)),
      }));

    return {
      timeframe: q.timeframe,
      rawRetentionDays: RUM_RAW_EVENT_RETENTION_DAYS,
      thresholds: VITAL_THRESHOLDS,
      score: experienceScore(vitals),
      vitals,
      trend: (facets?.trend ?? []).map((r) => ({
        bucket: new Date(r._id as string).toISOString(),
        lcp: round(first(r.lcp)),
        fcp: round(first(r.fcp)),
        ttfb: round(first(r.ttfb)),
        samples: Number(r.samples),
      })),
      routes: breakdown(facets?.routes, 'path').map((r) => ({ ...r, views: views.get(String(r.path)) ?? 0 })),
      devices: breakdown(facets?.devices, 'device'),
      countries: breakdown(facets?.countries, 'country'),
      os: (facets?.os ?? []).map((r) => ({ os: String(r._id ?? 'unknown'), views: Number(r.views) })),
      engagement: engagement(true),
      previous: hasPrevious ? engagement(false) : null,
      audienceCountries: (facets?.audienceCountries ?? []).map((r) => ({
        country: String(r._id ?? 'XX'),
        views: Number(r.views),
        visitors: Number(r.visitors),
        sessions: Number(r.sessions),
      })),
      countryTrend: countryTrend(facets?.countryTrend ?? [], COUNTRY_TREND_SERIES),
      entryPages: (facets?.entryPages ?? []).map((r) => ({ path: String(r._id), sessions: Number(r.sessions) })),
      exitPages: (facets?.exitPages ?? []).map((r) => ({ path: String(r._id), sessions: Number(r.sessions) })),
      hourOfDay: Array.from({ length: 24 }, (_, h) => Number((facets?.hourOfDay ?? []).find((r) => Number(r._id) === h)?.views ?? 0)),
    };
  }
}
