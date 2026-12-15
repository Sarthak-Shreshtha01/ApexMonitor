import { getPg } from '@infrastructure/db/postgres';
import { LATENCY_HIST_GROWTH } from '@shared/utils/math.utils';
import type { CreateSloInput, UpdateSloInput } from './dto/slo.dto';

export interface Slo {
  id: number;
  projectId: string;
  name: string;
  kind: 'availability' | 'latency';
  method: string | null;
  endpoint: string | null;
  target: number;
  thresholdMs: number | null;
  windowDays: 7 | 30;
  createdAt: string;
  updatedAt: string;
}

export interface WindowCount {
  total: number;
  good: number;
}

export interface SloStatus {
  /** Good share over the whole window, percent; null without traffic. */
  sli: number | null;
  total: number;
  bad: number;
  /** Bad requests the target allows over the window so far. */
  allowedBad: number;
  /** Share of the error budget left, percent (negative once spent); null without traffic. */
  budgetRemaining: number | null;
  /** How fast the budget burns: 1 = exactly on budget for the window. */
  burnRate1h: number | null;
  burnRate6h: number | null;
  state: 'healthy' | 'at_risk' | 'breached' | 'no_data';
  /** Per day, oldest first: requests, bad and the budget left at the end of that day. */
  daily: { day: string; total: number; bad: number; budgetRemaining: number | null }[];
}

const MAX_SLOS = 50;
const COLUMNS = `id, project_id, name, kind, method, endpoint, target::float AS target, threshold_ms, window_days, created_at, updated_at`;

function toSlo(r: Record<string, any>): Slo {
  return {
    id: Number(r.id),
    projectId: r.project_id,
    name: r.name,
    kind: r.kind,
    method: r.method,
    endpoint: r.endpoint,
    target: Number(r.target),
    thresholdMs: r.threshold_ms === null ? null : Number(r.threshold_ms),
    windowDays: Number(r.window_days) as 7 | 30,
    createdAt: new Date(r.created_at).toISOString(),
    updatedAt: new Date(r.updated_at).toISOString(),
  };
}

/** Requests at or under `thresholdMs` in a merged histogram (bucket k counts (G^(k-1), G^k] ms). */
export function countWithin(hist: readonly number[] | null | undefined, thresholdMs: number): number {
  let n = 0;
  (hist ?? []).forEach((count, k) => {
    const upper = k === 0 ? 1 : LATENCY_HIST_GROWTH ** k;
    if (upper <= thresholdMs * (1 + 1e-9)) n += Number(count ?? 0);
  });
  return n;
}

const pct = (n: number) => Number(n.toFixed(3));

/** Pure: turns window counts into SLI, budget, burn rates and state. */
export function evaluate(
  slo: Pick<Slo, 'target'>,
  window: WindowCount,
  last1h: WindowCount,
  last6h: WindowCount,
  days: { day: string; total: number; good: number }[],
): SloStatus {
  const allowedFraction = 1 - slo.target / 100;
  const badOf = (w: WindowCount) => Math.max(0, w.total - w.good);
  const burn = (w: WindowCount) => (w.total > 0 ? pct(badOf(w) / w.total / allowedFraction) : null);
  const bad = badOf(window);
  const allowedBad = window.total * allowedFraction;
  const budgetRemaining = window.total > 0 ? pct((1 - bad / allowedBad) * 100) : null;
  const burn1h = burn(last1h);
  const burn6h = burn(last6h);
  // Multi-window burn alerting (Google SRE workbook): fast burn on both 1h and 6h means trouble.
  const state: SloStatus['state'] =
    window.total === 0
      ? 'no_data'
      : (budgetRemaining ?? 0) <= 0
        ? 'breached'
        : (budgetRemaining ?? 100) < 25 || ((burn1h ?? 0) >= 6 && (burn6h ?? 0) >= 6)
          ? 'at_risk'
          : 'healthy';

  let cumTotal = 0;
  let cumBad = 0;
  const daily = days.map((d) => {
    cumTotal += d.total;
    cumBad += Math.max(0, d.total - d.good);
    const allowed = cumTotal * allowedFraction;
    return {
      day: d.day,
      total: d.total,
      bad: Math.max(0, d.total - d.good),
      budgetRemaining: cumTotal > 0 ? pct((1 - cumBad / allowed) * 100) : null,
    };
  });

  return {
    sli: window.total > 0 ? pct((window.good / window.total) * 100) : null,
    total: window.total,
    bad,
    allowedBad: Math.round(allowedBad),
    budgetRemaining,
    burnRate1h: burn1h,
    burnRate6h: burn6h,
    state,
    daily,
  };
}

export class SloRepository {
  private get db() {
    return getPg();
  }

  async list(projectId: string): Promise<Slo[]> {
    const { rows } = await this.db.query(`SELECT ${COLUMNS} FROM slos WHERE project_id = $1 ORDER BY id LIMIT ${MAX_SLOS}`, [projectId]);
    return rows.map(toSlo);
  }

  async get(projectId: string, id: number): Promise<Slo | null> {
    const { rows } = await this.db.query(`SELECT ${COLUMNS} FROM slos WHERE project_id = $1 AND id = $2`, [projectId, id]);
    return rows[0] ? toSlo(rows[0]) : null;
  }

  async count(projectId: string): Promise<number> {
    const { rows } = await this.db.query('SELECT COUNT(*)::int AS n FROM slos WHERE project_id = $1', [projectId]);
    return Number(rows[0]?.n ?? 0);
  }

  async create(input: CreateSloInput, userId: string): Promise<Slo> {
    const { rows } = await this.db.query(
      `INSERT INTO slos (project_id, name, kind, method, endpoint, target, threshold_ms, window_days, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING ${COLUMNS}`,
      [input.projectId, input.name, input.kind, input.method, input.endpoint, input.target, input.thresholdMs, input.windowDays, userId],
    );
    return toSlo(rows[0]);
  }

  /** Null when the objective isn't in the project. A threshold can only be set on latency objectives (the CHECK enforces it). */
  async update(projectId: string, id: number, patch: UpdateSloInput): Promise<Slo | null> {
    const map: Array<[keyof UpdateSloInput, string]> = [
      ['name', 'name'],
      ['method', 'method'],
      ['endpoint', 'endpoint'],
      ['target', 'target'],
      ['thresholdMs', 'threshold_ms'],
      ['windowDays', 'window_days'],
    ];
    const sets: string[] = [];
    const params: unknown[] = [projectId, id];
    for (const [field, column] of map) {
      if (patch[field] === undefined) continue;
      params.push(patch[field]);
      sets.push(`${column} = $${params.length}`);
    }
    const { rows } = await this.db.query(
      `UPDATE slos SET ${sets.join(', ')}, updated_at = NOW() WHERE project_id = $1 AND id = $2 RETURNING ${COLUMNS}`,
      params,
    );
    return rows[0] ? toSlo(rows[0]) : null;
  }

  async remove(projectId: string, id: number): Promise<Slo | null> {
    const { rows } = await this.db.query(`DELETE FROM slos WHERE project_id = $1 AND id = $2 RETURNING ${COLUMNS}`, [projectId, id]);
    return rows[0] ? toSlo(rows[0]) : null;
  }

  /** Counts for the objective's window, the last 1 and 6 hours, and per UTC day, from hourly_metrics. */
  async status(slo: Slo): Promise<SloStatus> {
    const scope = `project_id = $1 AND ($2::text IS NULL OR endpoint = $2) AND ($3::text IS NULL OR method = $3)`;
    const params = [slo.projectId, slo.endpoint, slo.method, `${slo.windowDays} days`];
    const since = (interval: string) => `hour_bucket >= date_trunc('hour', NOW() - ${interval}, 'UTC')`;
    const [windows, days] = await Promise.all([
      this.db.query(
        `SELECT
           COALESCE(SUM(request_count) FILTER (WHERE ${since('$4::interval')}), 0)::int AS w_total,
           COALESCE(SUM(COALESCE(server_error_count, error_count)) FILTER (WHERE ${since('$4::interval')}), 0)::int AS w_errors,
           apex_hist_sum(latency_hist) FILTER (WHERE ${since('$4::interval')}) AS w_hist,
           COALESCE(SUM(request_count) FILTER (WHERE ${since("interval '6 hours'")}), 0)::int AS h6_total,
           COALESCE(SUM(COALESCE(server_error_count, error_count)) FILTER (WHERE ${since("interval '6 hours'")}), 0)::int AS h6_errors,
           apex_hist_sum(latency_hist) FILTER (WHERE ${since("interval '6 hours'")}) AS h6_hist,
           COALESCE(SUM(request_count) FILTER (WHERE ${since("interval '1 hour'")}), 0)::int AS h1_total,
           COALESCE(SUM(COALESCE(server_error_count, error_count)) FILTER (WHERE ${since("interval '1 hour'")}), 0)::int AS h1_errors,
           apex_hist_sum(latency_hist) FILTER (WHERE ${since("interval '1 hour'")}) AS h1_hist
         FROM hourly_metrics WHERE ${scope} AND ${since('$4::interval')}`,
        params,
      ),
      this.db.query(
        `SELECT date_trunc('day', hour_bucket, 'UTC') AS day, SUM(request_count)::int AS total,
                COALESCE(SUM(COALESCE(server_error_count, error_count)), 0)::int AS errors, apex_hist_sum(latency_hist) AS hist
           FROM hourly_metrics WHERE ${scope} AND ${since('$4::interval')}
          GROUP BY 1 ORDER BY 1`,
        params,
      ),
    ]);
    const r = windows.rows[0] ?? {};
    const count = (total: unknown, errors: unknown, hist: number[] | null): WindowCount => {
      const t = Number(total ?? 0);
      const good = slo.kind === 'availability' ? t - Number(errors ?? 0) : Math.min(t, countWithin(hist, slo.thresholdMs ?? 0));
      return { total: t, good };
    };
    return evaluate(
      slo,
      count(r.w_total, r.w_errors, r.w_hist),
      count(r.h1_total, r.h1_errors, r.h1_hist),
      count(r.h6_total, r.h6_errors, r.h6_hist),
      days.rows.map((d) => ({ day: new Date(d.day).toISOString().slice(0, 10), ...count(d.total, d.errors, d.hist) })),
    );
  }
}
