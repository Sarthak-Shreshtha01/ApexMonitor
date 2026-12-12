import { AlertNotification, AlertsRepository, AlertRule, WindowStats } from '@modules/alerts/alerts.repository';
import { config } from '@config';
import { wakeOutboxRelay } from './outbox.relay';
import { getRedis } from '@infrastructure/redis';
import { INSTANCE_ID } from '@shared/instance';
import { ALERT_LAST_PASS_KEY } from '@shared/services/platform-health.service';

export const ALERT_EVALUATION_INTERVAL_MS = 60_000;
/** Redis key that makes one replica run each evaluation pass (expires on its own). */
export const ALERT_PASS_LOCK_KEY = 'alerts:evaluation-pass';
const ALERT_PASS_LOCK_MS = ALERT_EVALUATION_INTERVAL_MS - 5_000;

export interface Evaluation {
  breached: boolean;
  /** The measured value: error rate in % or p99 in ms; null without traffic. */
  value: number | null;
  /** Human-readable description of the measured value. */
  summary: string;
}

/** Pure: does `stats` breach `rule`? No traffic never breaches; `value` is then null and the rule keeps its state. */
export function evaluateRule(rule: Pick<AlertRule, 'condition_type' | 'threshold' | 'window_minutes'>, stats: WindowStats): Evaluation {
  const window = `last ${rule.window_minutes} min`;
  if (rule.condition_type === 'error_rate_high') {
    if (stats.totalRequests === 0) return { breached: false, value: null, summary: `no requests in the ${window}` };
    const rate = (stats.totalErrors / stats.totalRequests) * 100;
    return {
      breached: rate > rule.threshold,
      value: Number(rate.toFixed(2)),
      summary: `error rate ${rate.toFixed(2)}% (${stats.totalErrors}/${stats.totalRequests} requests, ${window}; threshold ${rule.threshold}%)`,
    };
  }
  if (rule.condition_type === 'latency_p99_high') {
    if (stats.p99Ms === null || stats.totalRequests === 0) return { breached: false, value: null, summary: `no requests in the ${window}` };
    return {
      breached: stats.p99Ms > rule.threshold,
      value: Math.round(stats.p99Ms),
      summary: `p99 latency ${Math.round(stats.p99Ms)}ms (${stats.totalRequests} requests, ${window}; threshold ${rule.threshold}ms)`,
    };
  }
  return { breached: false, value: null, summary: `unknown condition ${String(rule.condition_type)}` };
}

/**
 * Evaluates every active rule once a minute against the raw logs of its window.
 *
 * Each rule is `ok` or `firing`. Only transitions notify: ok → firing ("triggered") and
 * firing → ok ("resolved"). A rule that stays breached is not re-sent every minute. The
 * transition is a conditional UPDATE, so concurrent evaluators can't double-notify.
 */
export class AlertWorker {
  private repo = new AlertsRepository();
  private interval: NodeJS.Timeout | null = null;
  private running = false;

  /**
   * @param singleton with several replicas, only the one that takes the Redis pass lock
   *   evaluates (at most one pass per ~minute cluster-wide). The lock is not released early:
   *   it expires after 55 s, so a crashed replica can't block evaluation for long.
   */
  constructor(private readonly options: { singleton?: boolean } = {}) {}

  start(): void {
    console.log('👷 [Worker] AlertWorker started, evaluating rules every 60s');
    this.interval = setInterval(() => void this.evaluateRules(), ALERT_EVALUATION_INTERVAL_MS);
    void this.evaluateRules();
  }

  stop(): void {
    if (this.interval) clearInterval(this.interval);
    this.interval = null;
  }

  /** True while an evaluation pass is running (shutdown waits for it). */
  isBusy(): boolean {
    return this.running;
  }

  /** Runs one pass. Returns false if skipped (already running here, or another replica's turn). */
  async evaluateRules(): Promise<boolean> {
    if (this.running) return false; // a slow pass must not overlap the next tick
    this.running = true;
    try {
      if (this.options.singleton !== false) {
        const won = await getRedis().set(ALERT_PASS_LOCK_KEY, INSTANCE_ID, 'PX', ALERT_PASS_LOCK_MS, 'NX');
        if (won !== 'OK') return false;
      }
      const rules = await this.repo.getActiveRules();
      for (const rule of rules) {
        try {
          await this.processRule(rule);
        } catch (error) {
          console.error(`❌ [AlertWorker] Rule ${rule.id} failed:`, (error as Error).message);
        }
      }
      // Heartbeat for the status page: when did any replica last finish a pass?
      await getRedis().set(ALERT_LAST_PASS_KEY, String(Date.now()), 'PX', 24 * 60 * 60_000);
      return true;
    } catch (error) {
      console.error('❌ [AlertWorker] Failed to evaluate rules:', error);
      return false;
    } finally {
      this.running = false;
    }
  }

  private async processRule(rule: AlertRule): Promise<void> {
    const stats = await this.repo.getWindowStats(rule.project_id, rule.endpoint_filter, rule.window_minutes);
    const evaluation = evaluateRule(rule, stats);
    await this.repo.recordEvaluation(rule.id, evaluation.value);
    // No traffic is not evidence either way: requests stopping is often the outage itself, so a
    // firing rule stays firing (and an ok rule ok) until there is data again.
    if (evaluation.value === null) return;

    if (evaluation.breached && rule.state === 'ok') {
      const message = `Alert: ${rule.name}. ${capitalize(evaluation.summary)}.`;
      await this.moveAndNotify(rule, 'ok', 'firing', message, evaluation.value);
    } else if (!evaluation.breached && rule.state === 'firing') {
      const message = `Resolved: ${rule.name}. ${capitalize(evaluation.summary)}.`;
      await this.moveAndNotify(rule, 'firing', 'ok', message, evaluation.value);
    }
  }

  /**
   * The state change, the event row and its notifications are committed together; the outbox
   * relay then delivers the realtime event and the webhook, retrying until they succeed
   * (ADR-0006). A crash here loses nothing: either all of it is stored, or none of it.
   */
  private async moveAndNotify(
    rule: AlertRule,
    from: 'ok' | 'firing',
    to: 'ok' | 'firing',
    message: string,
    value: number | null,
  ): Promise<void> {
    const kind = to === 'firing' ? 'triggered' : 'resolved';
    const notifications = await this.notificationsFor(rule, kind, message, value);
    const eventId = await this.repo.transition(rule, from, to, message, value, notifications);
    if (eventId === null) return; // another evaluator moved it first
    console.log(`🚨 [Alert] ${message}`);
    wakeOutboxRelay();
  }

  private async notificationsFor(rule: AlertRule, kind: 'triggered' | 'resolved', message: string, value: number | null) {
    // Re-checked at send time: the person may have left the project since the rule was saved.
    const emailTo =
      rule.notify_email && (await this.repo.isConfirmedMemberEmail(rule.project_id, rule.notify_email)) ? rule.notify_email : null;
    if (rule.notify_email && !emailTo)
      console.warn(`[Alert] rule ${rule.id}: ${rule.notify_email} is not a confirmed member of the project; email skipped`);
    return buildAlertNotifications(rule, kind, message, value, { emailTo, dashboardUrl: config.FRONTEND_URL });
  }
}

/**
 * What to queue for one transition. Delivery (and its retries) happens in the outbox relay;
 * SSRF checks for webhooks happen there too (sendWebhook), so a refused URL fails its row for good.
 */
export function buildAlertNotifications(
  rule: AlertRule,
  kind: 'triggered' | 'resolved',
  message: string,
  value: number | null,
  options: { emailTo: string | null; dashboardUrl: string },
): AlertNotification[] {
  const link = `${options.dashboardUrl}/alerts`;
  const list: AlertNotification[] = [
    {
      topic: 'alert.realtime',
      payload: { alertRuleId: rule.id, projectId: rule.project_id, message, severity: kind === 'triggered' ? 'critical' : 'info' },
    },
  ];
  if (rule.notify_webhook) {
    list.push({
      topic: 'alert.webhook',
      payload: {
        url: rule.notify_webhook,
        body: {
          text: message,
          source: 'ApexMonitor',
          status: kind,
          rule: {
            id: rule.id,
            name: rule.name,
            condition: rule.condition_type,
            threshold: rule.threshold,
            windowMinutes: rule.window_minutes,
          },
          projectId: rule.project_id,
          value,
        },
      },
    });
  }
  if (rule.notify_slack) {
    const icon = kind === 'triggered' ? ':rotating_light:' : ':white_check_mark:';
    list.push({
      topic: 'alert.slack',
      payload: { url: rule.notify_slack, text: `${icon} ${message}\n<${link}|Open alerts in ApexMonitor>` },
    });
  }
  if (options.emailTo) {
    list.push({
      topic: 'alert.email',
      payload: {
        to: options.emailTo,
        subject: `${kind === 'triggered' ? '[Firing]' : '[Resolved]'} ${rule.name}`,
        text: [
          message,
          '',
          `Rule: ${rule.name}${rule.endpoint_filter ? ` on ${rule.endpoint_filter}` : ''}`,
          `Open alerts: ${link}`,
          '',
          'You get this because your address is set on this alert rule in ApexMonitor.',
        ].join('\n'),
      },
    });
  }
  return list;
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
