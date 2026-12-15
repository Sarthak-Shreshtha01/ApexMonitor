import { z } from 'zod';
import { assertSafeWebhookUrl, UnsafeWebhookError } from '@shared/net/webhook';

export const ALERT_CONDITIONS = ['error_rate_high', 'latency_p99_high', 'slo_burn_rate'] as const;
export type AlertCondition = (typeof ALERT_CONDITIONS)[number];

const PROJECT_ID = z.string().regex(/^proj_[A-Za-z0-9_-]{16,}$/, 'Invalid projectId');

/** https only and not a private/loopback literal; DNS is checked again at send time. */
const WebhookUrl = z
  .string()
  .trim()
  .max(2048)
  .superRefine((value, ctx) => {
    try {
      assertSafeWebhookUrl(value);
    } catch (error) {
      ctx.addIssue({ code: 'custom', message: error instanceof UnsafeWebhookError ? error.message : 'Invalid webhook URL' });
    }
  });

/** A Slack incoming-webhook URL (Slack → Apps → Incoming Webhooks). */
const SlackWebhookUrl = z
  .string()
  .trim()
  .max(2048)
  .regex(
    /^https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9/_-]+$/,
    'Use a Slack incoming-webhook URL (https://hooks.slack.com/services/…)',
  );

const RuleFields = z.object({
  name: z.string().trim().min(1).max(100),
  conditionType: z.enum(ALERT_CONDITIONS),
  /** error_rate_high: percent (0–100). latency_p99_high: milliseconds. slo_burn_rate: burn multiple (14.4 = a 30-day budget gone in ~2 days). */
  threshold: z.number().finite().positive(),
  /** The objective a slo_burn_rate rule watches; must be in the same project. */
  sloId: z.number().int().positive().nullable().optional(),
  windowMinutes: z.number().int().min(1).max(1440).default(5),
  endpointFilter: z.string().trim().min(1).max(512).nullable().optional(),
  notifyWebhook: WebhookUrl.nullable().optional(),
  /** Must belong to a member of the project who has confirmed it (checked by the controller and again at send time). */
  notifyEmail: z.string().trim().toLowerCase().email().max(255).nullable().optional(),
  notifySlack: SlackWebhookUrl.nullable().optional(),
  isActive: z.boolean().default(true),
  /** Called (POST, through the SSRF guard) when the rule fires; only recorded while dry-run is on. */
  remediationUrl: WebhookUrl.nullable().optional(),
  remediationDryRun: z.boolean().default(true),
  remediationCooldownMinutes: z.number().int().min(1).max(1440).default(30),
});

const thresholdInRange = (rule: { conditionType?: AlertCondition; threshold?: number }) =>
  rule.threshold === undefined ||
  (rule.conditionType === 'error_rate_high'
    ? rule.threshold <= 100
    : rule.conditionType === 'slo_burn_rate'
      ? rule.threshold <= 1000
      : true);
const thresholdMessage = {
  message: 'An error-rate threshold is a percentage between 0 and 100; a burn-rate threshold is at most 1000',
  path: ['threshold'],
};

/** An SLO rule names its objective; no other rule may. */
const sloMatchesCondition = (rule: { conditionType?: AlertCondition; sloId?: number | null }) =>
  rule.conditionType === undefined || (rule.conditionType === 'slo_burn_rate') === (rule.sloId !== null && rule.sloId !== undefined);
const sloMessage = { message: 'sloId is required for slo_burn_rate rules and not allowed otherwise', path: ['sloId'] };

export const CreateAlertRuleDto = RuleFields.extend({ projectId: PROJECT_ID })
  .refine(thresholdInRange, thresholdMessage)
  .refine(sloMatchesCondition, sloMessage);

/** PATCH: any subset of fields; the condition/threshold/objective trio is re-checked against the stored rule. */
export const UpdateAlertRuleDto = RuleFields.partial()
  .extend({
    windowMinutes: z.number().int().min(1).max(1440).optional(),
    isActive: z.boolean().optional(),
    remediationDryRun: z.boolean().optional(),
    remediationCooldownMinutes: z.number().int().min(1).max(1440).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to update' });

export const ProjectQueryDto = z.object({ projectId: PROJECT_ID });

export const RemediationRunsQueryDto = ProjectQueryDto.extend({ limit: z.coerce.number().int().min(1).max(200).default(50) });

export const AlertEventsQueryDto = ProjectQueryDto.extend({
  ruleId: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export const RuleIdParamDto = z.object({ ruleId: z.coerce.number().int().positive() });

export type CreateAlertRuleInput = z.infer<typeof CreateAlertRuleDto>;
export type UpdateAlertRuleInput = z.infer<typeof UpdateAlertRuleDto>;
export type AlertEventsQuery = z.infer<typeof AlertEventsQueryDto>;

export { thresholdInRange, sloMatchesCondition };
