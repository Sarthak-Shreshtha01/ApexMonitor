import type { PipelineStage } from 'mongoose';
import { ApiLog } from '@modules/logs/logs.schema';
import type { AnalysisQuery } from './dto/analysis.dto';

export const DIMENSIONS = ['endpoint', 'status', 'region', 'client', 'userAgent', 'sdkVersion', 'tag'] as const;
export type Dimension = (typeof DIMENSIONS)[number];

/** The baseline is the stretch just before the incident: 4× its length, between 1 and 24 hours. */
export function baselineWindow(from: Date, to: Date): { from: Date; to: Date } {
  const len = to.getTime() - from.getTime();
  const span = Math.min(Math.max(len * 4, 3_600_000), 24 * 3_600_000);
  return { from: new Date(from.getTime() - span), to: from };
}

export interface Side {
  requests: number;
  errors: number;
  serverErrors: number;
  p95: number | null;
}
export interface Row {
  value: string;
  incident: Side;
  baseline: Side;
}
export interface Totals {
  incident: Side & { minutes: number };
  baseline: Side & { minutes: number };
}

const EMPTY: Side = { requests: 0, errors: 0, serverErrors: 0, p95: null };
const MAX_TIME_MS = 15_000;
const PER_DIMENSION = 25;

const groupSide = {
  requests: { $sum: 1 },
  errors: { $sum: { $cond: [{ $gte: ['$statusCode', 400] }, 1, 0] } },
  serverErrors: { $sum: { $cond: [{ $gte: ['$statusCode', 500] }, 1, 0] } },
  p95: { $percentile: { input: '$latencyMs', p: [0.95], method: 'approximate' } },
};

const KEYS: Record<Dimension, unknown> = {
  endpoint: { $concat: ['$method', ' ', '$endpoint'] },
  status: { $toString: '$statusCode' },
  region: '$region',
  client: '$ip',
  userAgent: '$userAgent',
  sdkVersion: '$sdkVersion',
  tag: '$tags',
};

function facet(dim: Dimension): PipelineStage.FacetPipelineStage[] {
  return [
    ...(dim === 'tag' ? [{ $unwind: '$tags' } as PipelineStage.FacetPipelineStage] : []),
    { $group: { _id: { v: KEYS[dim], incident: '$incident' }, ...groupSide } } as unknown as PipelineStage.FacetPipelineStage,
    // Values that matter in the incident first: most errors, then most requests.
    { $sort: { '_id.incident': -1, errors: -1, requests: -1, '_id.v': 1 } },
  ];
}

const side = (r: Record<string, any> | undefined): Side =>
  r
    ? { requests: r.requests, errors: r.errors, serverErrors: r.serverErrors, p95: r.p95?.[0] === undefined ? null : Math.round(r.p95[0]) }
    : { ...EMPTY };

/** Pairs incident and baseline rows per value; keeps the values that matter most in the incident. */
export function pairRows(rows: Record<string, any>[], limit = PER_DIMENSION): Row[] {
  const byValue = new Map<string, Row>();
  for (const r of rows) {
    const value = r._id.v === null || r._id.v === undefined || r._id.v === '' ? '(none)' : String(r._id.v);
    const row = byValue.get(value) ?? { value, incident: { ...EMPTY }, baseline: { ...EMPTY } };
    row[r._id.incident ? 'incident' : 'baseline'] = side(r);
    byValue.set(value, row);
  }
  return [...byValue.values()]
    .sort((a, b) => b.incident.errors - a.incident.errors || b.incident.requests - a.incident.requests || a.value.localeCompare(b.value))
    .slice(0, limit);
}

/** Raw-log breakdowns of an incident window and its baseline, per dimension. */
export class AnalysisRepository {
  async breakdown(q: AnalysisQuery): Promise<{ totals: Totals; dimensions: Record<Dimension, Row[]>; baseline: { from: Date; to: Date } }> {
    const baseline = baselineWindow(q.from, q.to);
    const match: Record<string, unknown> = { projectId: q.projectId, timestamp: { $gte: baseline.from, $lte: q.to } };
    if (q.endpoint) match.endpoint = q.endpoint;
    if (q.method) match.method = q.method;

    const [result] = await ApiLog.aggregate<Record<string, Record<string, any>[]>>([
      { $match: match },
      { $addFields: { incident: { $gte: ['$timestamp', q.from] } } },
      {
        $facet: {
          totals: [{ $group: { _id: { v: null, incident: '$incident' }, ...groupSide } } as unknown as PipelineStage.FacetPipelineStage],
          ...Object.fromEntries(DIMENSIONS.map((d) => [d, facet(d)])),
        },
      },
    ]).option({ maxTimeMS: MAX_TIME_MS, allowDiskUse: true });

    const totalsRows = result?.totals ?? [];
    const minutes = (a: Date, b: Date) => Math.max(1, (b.getTime() - a.getTime()) / 60_000);
    return {
      baseline,
      totals: {
        incident: { ...side(totalsRows.find((r) => r._id.incident)), minutes: minutes(q.from, q.to) },
        baseline: { ...side(totalsRows.find((r) => !r._id.incident)), minutes: minutes(baseline.from, baseline.to) },
      },
      dimensions: Object.fromEntries(DIMENSIONS.map((d) => [d, pairRows(result?.[d] ?? [])])) as Record<Dimension, Row[]>,
    };
  }
}
