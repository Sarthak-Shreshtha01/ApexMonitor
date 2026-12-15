import { getPg } from '@infrastructure/db/postgres';
import type { PipelineStage } from 'mongoose';
import { ApiLog } from '@modules/logs/logs.schema';
import type { AlertCondition, CreateAlertRuleInput, UpdateAlertRuleInput } from './dto/alert-rule.dto';

export type AlertState = 'ok' | 'firing';

export interface AlertRule {
  id: number;
  project_id: string;
  name: string;
  condition_type: AlertCondition;
  endpoint_filter: string | null;
  threshold: number;
  window_minutes: number;
  notify_webhook: string | null;
  notify_email: string | null;
  notify_slack: string | null;
  slo_id: number | null;
  remediation_url: string | null;
  remediation_dry_run: boolean;
  remediation_cooldown_minutes: number;
  last_remediated_at: Date | null;
  is_active: boolean;
  state: AlertState;
  last_value: number | null;
  last_evaluated_at: Date | null;
  last_triggered_at: Date | null;
  last_resolved_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

/** One outbox row to queue with an alert transition: `alert.realtime`, `alert.webhook`, `alert.slack` or `alert.email`. */
export interface AlertNotification {
  topic: string;
  payload: Record<string, unknown>;
}

export interface WindowStats {
  totalRequests: number;
  totalErrors: number;
  /** null when there was no traffic in the window */
  p99Ms: number | null;
}

/** API field ↔ column for the editable parts of a rule. */
const EDITABLE: Array<[keyof UpdateAlertRuleInput, string]> = [
  ['name', 'name'],
  ['conditionType', 'condition_type'],
  ['threshold', 'threshold'],
  ['windowMinutes', 'window_minutes'],
  ['endpointFilter', 'endpoint_filter'],
  ['notifyWebhook', 'notify_webhook'],
  ['notifyEmail', 'notify_email'],
  ['notifySlack', 'notify_slack'],
  ['isActive', 'is_active'],
  ['sloId', 'slo_id'],
  ['remediationUrl', 'remediation_url'],
  ['remediationDryRun', 'remediation_dry_run'],
  ['remediationCooldownMinutes', 'remediation_cooldown_minutes'],
];

export interface RemediationRun {
  id: number;
  ruleId: number | null;
  ruleName: string;
  eventId: number;
  url: string;
  dryRun: boolean;
  status: 'dry_run' | 'succeeded' | 'retrying' | 'failed';
  attempts: number;
  responseStatus: number | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

export class AlertsRepository {
  private get db() {
    return getPg();
  }

  // ---------------------------------------------------------------- rules (CRUD)

  async listRules(projectId: string): Promise<AlertRule[]> {
    const { rows } = await this.db.query(`SELECT * FROM alert_rules WHERE project_id = $1 ORDER BY created_at DESC, id DESC`, [projectId]);
    return rows.map(normalizeRule);
  }

  async getRule(projectId: string, ruleId: number): Promise<AlertRule | undefined> {
    const { rows } = await this.db.query(`SELECT * FROM alert_rules WHERE id = $1 AND project_id = $2`, [ruleId, projectId]);
    return rows[0] ? normalizeRule(rows[0]) : undefined;
  }

  async createRule(input: CreateAlertRuleInput): Promise<AlertRule> {
    const { rows } = await this.db.query(
      `INSERT INTO alert_rules
         (project_id, name, condition_type, threshold, window_minutes, endpoint_filter, notify_webhook, notify_email, notify_slack, is_active,
          slo_id, remediation_url, remediation_dry_run, remediation_cooldown_minutes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
       RETURNING *`,
      [
        input.projectId,
        input.name,
        input.conditionType,
        input.threshold,
        input.windowMinutes,
        input.endpointFilter ?? null,
        input.notifyWebhook ?? null,
        input.notifyEmail ?? null,
        input.notifySlack ?? null,
        input.isActive,
        input.sloId ?? null,
        input.remediationUrl ?? null,
        input.remediationDryRun,
        input.remediationCooldownMinutes,
      ],
    );
    return normalizeRule(rows[0]);
  }

  /**
   * Updates the given fields. Changing what a rule measures (condition, threshold, window,
   * endpoint) or disabling it resets it to `ok`, so the next evaluation decides afresh.
   */
  async updateRule(projectId: string, ruleId: number, patch: UpdateAlertRuleInput): Promise<AlertRule | undefined> {
    const sets: string[] = [];
    const params: unknown[] = [ruleId, projectId];
    for (const [field, column] of EDITABLE) {
      if (patch[field] === undefined) continue;
      params.push(patch[field]);
      sets.push(`${column} = $${params.length}`);
    }
    const redefines = (['conditionType', 'threshold', 'windowMinutes', 'endpointFilter', 'sloId'] as const).some(
      (f) => patch[f] !== undefined,
    );
    if (redefines || patch.isActive === false) sets.push(`state = 'ok'`);
    sets.push('updated_at = NOW()');

    const { rows } = await this.db.query(`UPDATE alert_rules SET ${sets.join(', ')} WHERE id = $1 AND project_id = $2 RETURNING *`, params);
    return rows[0] ? normalizeRule(rows[0]) : undefined;
  }

  async deleteRule(projectId: string, ruleId: number): Promise<boolean> {
    const { rowCount } = await this.db.query(`DELETE FROM alert_rules WHERE id = $1 AND project_id = $2`, [ruleId, projectId]);
    return (rowCount ?? 0) > 0;
  }

  async listEvents(projectId: string, limit: number, ruleId?: number) {
    const { rows } = await this.db.query(
      `SELECT e.id, e.alert_rule_id, e.kind, e.message, e.value, e.triggered_at, r.name AS rule_name
         FROM alert_events e
         LEFT JOIN alert_rules r ON r.id = e.alert_rule_id
        WHERE e.project_id = $1 AND ($2::bigint IS NULL OR e.alert_rule_id = $2)
        ORDER BY e.triggered_at DESC, e.id DESC
        LIMIT $3`,
      [projectId, ruleId ?? null, limit],
    );
    return rows.map((r) => ({
      id: Number(r.id),
      ruleId: Number(r.alert_rule_id),
      ruleName: (r.rule_name as string | null) ?? null,
      kind: r.kind as 'triggered' | 'resolved',
      message: r.message as string,
      value: r.value === null || r.value === undefined ? null : Number(r.value),
      at: new Date(r.triggered_at).toISOString(),
    }));
  }

  async listRemediationRuns(projectId: string, limit: number): Promise<RemediationRun[]> {
    const { rows } = await this.db.query(`SELECT * FROM remediation_runs WHERE project_id = $1 ORDER BY id DESC LIMIT $2`, [
      projectId,
      limit,
    ]);
    return rows.map((r) => ({
      id: Number(r.id),
      ruleId: r.alert_rule_id === null ? null : Number(r.alert_rule_id),
      ruleName: r.rule_name,
      eventId: Number(r.alert_event_id),
      url: r.url,
      dryRun: r.dry_run,
      status: r.status,
      attempts: Number(r.attempts),
      responseStatus: r.response_status === null ? null : Number(r.response_status),
      error: r.error,
      createdAt: new Date(r.created_at).toISOString(),
      updatedAt: new Date(r.updated_at).toISOString(),
    }));
  }

  // ---------------------------------------------------------------- evaluation

  async getActiveRules(): Promise<AlertRule[]> {
    const { rows } = await this.db.query(`SELECT * FROM alert_rules WHERE is_active = TRUE ORDER BY id`);
    return rows.map(normalizeRule);
  }

  /**
   * Request count, errors (status >= 400) and p99 latency over the last `windowMinutes`,
   * read from raw logs so short windows mean what they say.
   */
  async getWindowStats(projectId: string, endpoint: string | null, windowMinutes: number, now = new Date()): Promise<WindowStats> {
    const match: Record<string, unknown> = {
      projectId,
      timestamp: { $gte: new Date(now.getTime() - windowMinutes * 60_000), $lte: now },
    };
    if (endpoint) match.endpoint = endpoint;

    // $percentile needs MongoDB 7.0+; mongoose's types don't include it yet.
    const group = {
      $group: {
        _id: null,
        total: { $sum: 1 },
        errors: { $sum: { $cond: [{ $gte: ['$statusCode', 400] }, 1, 0] } },
        p99: { $percentile: { input: '$latencyMs', p: [0.99], method: 'approximate' } },
      },
    } as unknown as PipelineStage;
    const [row] = await ApiLog.aggregate<{ total: number; errors: number; p99: number[] | null }>([{ $match: match }, group]);
    if (!row) return { totalRequests: 0, totalErrors: 0, p99Ms: null };
    return { totalRequests: row.total, totalErrors: row.errors, p99Ms: row.p99?.[0] ?? null };
  }

  async recordEvaluation(ruleId: number, value: number | null): Promise<void> {
    await this.db.query(`UPDATE alert_rules SET last_value = $2, last_evaluated_at = NOW() WHERE id = $1`, [ruleId, value]);
  }

  /**
   * True if `email` belongs to the project's owner or a member, and that person has confirmed it.
   * Alert email goes only to such addresses, so rules cannot be used to mail strangers.
   */
  async isConfirmedMemberEmail(projectId: string, email: string): Promise<boolean> {
    const { rows } = await this.db.query(
      `SELECT 1 FROM users u
        WHERE lower(u.email) = lower($2) AND u.email_verified_at IS NOT NULL
          AND (u.id = (SELECT owner_user_id FROM projects WHERE id = $1)
               OR u.id IN (SELECT user_id FROM project_members WHERE project_id = $1))
        LIMIT 1`,
      [projectId, email],
    );
    return rows.length > 0;
  }

  /**
   * Moves a rule between states, records the event and queues its notifications, all in one
   * statement: either everything is committed or nothing is (ADR-0006). The conditional
   * UPDATE makes concurrent evaluators race safely; only the winner inserts anything.
   *
   * Each `notifications` entry becomes one outbox row with the new event id added to its
   * payload. Returns the event id, or null if the rule was not in state `from`.
   */
  async transition(
    rule: AlertRule,
    from: AlertState,
    to: AlertState,
    message: string,
    value: number | null,
    notifications: AlertNotification[],
    remediating = false,
  ): Promise<number | null> {
    const stamp = to === 'firing' ? 'last_triggered_at' : 'last_resolved_at';
    const { rows } = await this.db.query(
      `WITH moved AS (
         UPDATE alert_rules SET state = $3, ${stamp} = NOW(),
                last_remediated_at = CASE WHEN $8 THEN NOW() ELSE last_remediated_at END
          WHERE id = $1 AND state = $2 AND is_active = TRUE
        RETURNING id, project_id
       ), event AS (
         INSERT INTO alert_events (alert_rule_id, project_id, kind, message, value)
         SELECT id, project_id, $4, $5, $6 FROM moved
         RETURNING id, project_id
       ), queued AS (
         INSERT INTO outbox (topic, project_id, payload)
         SELECT n->>'topic', e.project_id, (n->'payload') || jsonb_build_object('eventId', e.id)
           FROM event e CROSS JOIN jsonb_array_elements($7::jsonb) AS n
       )
       SELECT id FROM event`,
      [rule.id, from, to, to === 'firing' ? 'triggered' : 'resolved', message, value, JSON.stringify(notifications), remediating],
    );
    return rows.length > 0 ? Number(rows[0].id) : null;
  }
}

function normalizeRule(row: Record<string, any>): AlertRule {
  return {
    ...(row as AlertRule),
    id: Number(row.id),
    threshold: Number(row.threshold),
    window_minutes: Number(row.window_minutes),
    slo_id: row.slo_id === null || row.slo_id === undefined ? null : Number(row.slo_id),
    remediation_url: row.remediation_url ?? null,
    remediation_dry_run: row.remediation_dry_run ?? true,
    remediation_cooldown_minutes: Number(row.remediation_cooldown_minutes ?? 30),
    last_remediated_at: row.last_remediated_at ?? null,
    last_value: row.last_value === null || row.last_value === undefined ? null : Number(row.last_value),
    state: (row.state ?? 'ok') as AlertState,
  };
}
