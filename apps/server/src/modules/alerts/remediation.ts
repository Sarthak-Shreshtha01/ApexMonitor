import { getPg } from '@infrastructure/db/postgres';
import { sendWebhook, UnsafeWebhookError } from '@shared/net/webhook';
import { OUTBOX_MAX_ATTEMPTS, PermanentDeliveryError, type OutboxMessage } from '@shared/outbox/outbox';
import { auditLogService } from '@shared/services/audit-log.service';

/** Payload of an `alert.remediation` outbox row (queued with the alert transition, see alert.worker.ts). */
export interface RemediationPayload {
  url: string;
  dryRun: boolean;
  ruleId: number;
  ruleName: string;
  projectId: string;
  eventId: number;
  body: Record<string, unknown>;
}

type RunStatus = 'dry_run' | 'succeeded' | 'retrying' | 'failed';

async function recordRun(p: RemediationPayload, status: RunStatus, attempts: number, responseStatus: number | null, error: string | null) {
  await getPg().query(
    `INSERT INTO remediation_runs (project_id, alert_rule_id, alert_event_id, rule_name, url, dry_run, status, attempts, response_status, error)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     ON CONFLICT (alert_event_id) DO UPDATE
       SET status = EXCLUDED.status, attempts = EXCLUDED.attempts, response_status = EXCLUDED.response_status,
           error = EXCLUDED.error, updated_at = NOW()`,
    [p.projectId, p.ruleId, p.eventId, p.ruleName, p.url, p.dryRun, status, attempts, responseStatus, error?.slice(0, 1000) ?? null],
  );
}

function audit(p: RemediationPayload, action: string, metadata: Record<string, unknown>): void {
  void auditLogService.recordSafe({
    actorUserId: null,
    projectId: p.projectId,
    action,
    resourceType: 'alert_rule',
    resourceId: String(p.ruleId),
    metadata: { name: p.ruleName, eventId: p.eventId, host: safeHost(p.url), ...metadata },
  });
}

const safeHost = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
};

/**
 * Delivers one remediation: in dry-run it only records what would have been called; otherwise it
 * POSTs to the owner's hook (SSRF-guarded, no redirects, 5 s timeout) with the event id header so
 * the receiver can ignore a repeat (delivery is at least once). Every outcome is a
 * `remediation_runs` row; the final ones also go to the project's Activity.
 */
export async function deliverRemediation(message: OutboxMessage, send = sendWebhook): Promise<void> {
  const p = { ...(message.payload as unknown as RemediationPayload), projectId: message.projectId ?? (message.payload as any).projectId };
  if (p.dryRun) {
    await recordRun(p, 'dry_run', message.attempts, null, null);
    audit(p, 'remediation.dry_run', {});
    return;
  }
  try {
    const status = await send(p.url, { ...p.body, eventId: p.eventId }, { headers: { 'x-apexmonitor-event-id': String(p.eventId) } });
    await recordRun(p, 'succeeded', message.attempts, status, null);
    audit(p, 'remediation.succeeded', { status });
  } catch (error) {
    const permanent = error instanceof UnsafeWebhookError;
    const final = permanent || message.attempts >= OUTBOX_MAX_ATTEMPTS;
    const text = (error as Error).message;
    await recordRun(p, final ? 'failed' : 'retrying', message.attempts, null, text);
    if (final) audit(p, 'remediation.failed', { error: text.slice(0, 200), attempts: message.attempts });
    throw permanent ? new PermanentDeliveryError(text) : error;
  }
}
