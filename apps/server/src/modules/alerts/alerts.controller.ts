import { Request, Response } from 'express';
import { errorBody, successBody } from '@shared/http/api-contract';
import { auditLogService } from '@shared/services/audit-log.service';
import { assertEmailVerified } from '@shared/auth/email-verified';
import { SloRepository } from '@modules/slos/slo.repository';
import { AlertRule, AlertsRepository } from './alerts.repository';
import {
  AlertEventsQueryDto,
  CreateAlertRuleDto,
  ProjectQueryDto,
  RemediationRunsQueryDto,
  RuleIdParamDto,
  sloMatchesCondition,
  thresholdInRange,
  UpdateAlertRuleDto,
} from './dto/alert-rule.dto';

/** API shape of a rule (camelCase, no internal columns). */
export function toRuleView(rule: AlertRule) {
  return {
    id: rule.id,
    projectId: rule.project_id,
    name: rule.name,
    conditionType: rule.condition_type,
    threshold: rule.threshold,
    windowMinutes: rule.window_minutes,
    endpointFilter: rule.endpoint_filter,
    notifyWebhook: rule.notify_webhook,
    notifyEmail: rule.notify_email,
    notifySlack: rule.notify_slack,
    sloId: rule.slo_id,
    remediationUrl: rule.remediation_url,
    remediationDryRun: rule.remediation_dry_run,
    remediationCooldownMinutes: rule.remediation_cooldown_minutes,
    lastRemediatedAt: iso(rule.last_remediated_at),
    isActive: rule.is_active,
    state: rule.state,
    lastValue: rule.last_value,
    lastEvaluatedAt: iso(rule.last_evaluated_at),
    lastTriggeredAt: iso(rule.last_triggered_at),
    lastResolvedAt: iso(rule.last_resolved_at),
    createdAt: iso(rule.created_at),
    updatedAt: iso(rule.updated_at),
  };
}

const iso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString() : null);

/**
 * Alert rules for a project. `requireProjectAccess` has already checked membership (and
 * ownership for writes) and set `req.project.id`; every query is scoped to that project.
 * Zod errors become 400 through the global error handler.
 */
export class AlertsController {
  private repo = new AlertsRepository();
  private slos = new SloRepository();

  listRules = async (req: Request, res: Response): Promise<void> => {
    const { projectId } = ProjectQueryDto.parse(req.query);
    const rules = await this.repo.listRules(projectId);
    res.status(200).json(successBody(res, { projectId, rules: rules.map(toRuleView) }));
  };

  createRule = async (req: Request, res: Response): Promise<void> => {
    const input = CreateAlertRuleDto.parse(req.body);
    await this.checkChannels(req, input.projectId, input);
    await this.checkSlo(input.projectId, input.sloId);
    const rule = await this.repo.createRule(input);
    this.audit(req, 'alert_rule.created', rule);
    res.status(201).json(successBody(res, { rule: toRuleView(rule) }));
  };

  updateRule = async (req: Request, res: Response): Promise<void> => {
    const { projectId } = ProjectQueryDto.parse(req.query);
    const { ruleId } = RuleIdParamDto.parse(req.params);
    const patch = UpdateAlertRuleDto.parse(req.body);

    const current = await this.repo.getRule(projectId, ruleId);
    if (!current) {
      res.status(404).json(errorBody(res, 'NOT_FOUND', 'Alert rule not found'));
      return;
    }
    await this.checkChannels(req, projectId, patch);
    const merged = {
      conditionType: patch.conditionType ?? current.condition_type,
      threshold: patch.threshold ?? current.threshold,
      sloId: patch.sloId !== undefined ? patch.sloId : current.slo_id,
    };
    if (!thresholdInRange(merged)) {
      res
        .status(400)
        .json(
          errorBody(
            res,
            'VALIDATION_ERROR',
            'An error-rate threshold is a percentage between 0 and 100; a burn-rate threshold is at most 1000',
          ),
        );
      return;
    }
    if (!sloMatchesCondition(merged)) {
      res.status(400).json(errorBody(res, 'VALIDATION_ERROR', 'sloId is required for slo_burn_rate rules and not allowed otherwise'));
      return;
    }
    if (patch.sloId) await this.checkSlo(projectId, patch.sloId);

    const rule = await this.repo.updateRule(projectId, ruleId, patch);
    if (!rule) {
      res.status(404).json(errorBody(res, 'NOT_FOUND', 'Alert rule not found'));
      return;
    }
    this.audit(req, 'alert_rule.updated', rule, { fields: Object.keys(patch) });
    res.status(200).json(successBody(res, { rule: toRuleView(rule) }));
  };

  deleteRule = async (req: Request, res: Response): Promise<void> => {
    const { projectId } = ProjectQueryDto.parse(req.query);
    const { ruleId } = RuleIdParamDto.parse(req.params);
    if (!(await this.repo.deleteRule(projectId, ruleId))) {
      res.status(404).json(errorBody(res, 'NOT_FOUND', 'Alert rule not found'));
      return;
    }
    void auditLogService.recordSafe({
      actorUserId: req.user?.id ?? null,
      projectId,
      action: 'alert_rule.deleted',
      resourceType: 'alert_rule',
      resourceId: String(ruleId),
      ipAddress: req.ip,
      userAgent: req.get('user-agent') ?? null,
    });
    res.status(204).send();
  };

  listEvents = async (req: Request, res: Response): Promise<void> => {
    const query = AlertEventsQueryDto.parse(req.query);
    const events = await this.repo.listEvents(query.projectId, query.limit, query.ruleId);
    res.status(200).json(successBody(res, { projectId: query.projectId, events }));
  };

  /** Remediation calls made by this project's rules, newest first. */
  listRemediations = async (req: Request, res: Response): Promise<void> => {
    const query = RemediationRunsQueryDto.parse(req.query);
    const runs = await this.repo.listRemediationRuns(query.projectId, query.limit);
    res.status(200).json(successBody(res, { projectId: query.projectId, runs }));
  };

  private async checkSlo(projectId: string, sloId: number | null | undefined): Promise<void> {
    if (sloId && !(await this.slos.get(projectId, sloId))) throw new Error('SLO_NOT_FOUND');
  }

  /** Setting any channel that contacts someone (or a remediation hook) needs a confirmed account; email must go to a confirmed member. */
  private async checkChannels(
    req: Request,
    projectId: string,
    input: { notifyEmail?: string | null; notifySlack?: string | null; notifyWebhook?: string | null; remediationUrl?: string | null },
  ): Promise<void> {
    if (!input.notifyEmail && !input.notifySlack && !input.notifyWebhook && !input.remediationUrl) return;
    await assertEmailVerified(req.user?.id);
    if (input.notifyEmail && !(await this.repo.isConfirmedMemberEmail(projectId, input.notifyEmail))) {
      throw new Error('ALERT_EMAIL_NOT_MEMBER');
    }
  }

  private audit(req: Request, action: string, rule: AlertRule, extra: Record<string, unknown> = {}): void {
    void auditLogService.recordSafe({
      actorUserId: req.user?.id ?? null,
      projectId: rule.project_id,
      action,
      resourceType: 'alert_rule',
      resourceId: String(rule.id),
      metadata: {
        name: rule.name,
        conditionType: rule.condition_type,
        threshold: rule.threshold,
        remediation: rule.remediation_url ? (rule.remediation_dry_run ? 'dry_run' : 'live') : 'off',
        ...extra,
      },
      ipAddress: req.ip,
      userAgent: req.get('user-agent') ?? null,
    });
  }
}
