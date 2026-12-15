import { eventBus } from '@events/event-bus';
import { sendWebhook, UnsafeWebhookError } from '@shared/net/webhook';
import { OutboxMessage, OutboxStore, PermanentDeliveryError } from '@shared/outbox/outbox';
import { getMailTransport, Mail } from '@shared/net/mailer';
import { deliverRemediation } from '@modules/alerts/remediation';

export const OUTBOX_POLL_INTERVAL_MS = 2_000;
const BATCH_SIZE = 50;
const CLEANUP_EVERY_MS = 60 * 60_000;

export type OutboxHandler = (message: OutboxMessage) => Promise<void>;

/** Payload of an `alert.realtime` row: exactly what the websocket layer gets. */
interface AlertRealtimePayload {
  eventId: number;
  alertRuleId: number;
  projectId: string;
  message: string;
  severity: 'critical' | 'info';
}

/** Payload of an `alert.webhook` row: the URL at the time of the alert, and the body to POST. */
interface AlertWebhookPayload {
  url: string;
  /** Rows queued before 2026-12-12 carry the event id inside `body`. */
  eventId?: number;
  body: Record<string, unknown> & { eventId?: number };
}

/** Slack incoming webhooks refuse anything but their own host; the SSRF guard applies too. */
async function postWebhook(url: string, body: unknown, eventId: number | undefined): Promise<void> {
  try {
    // The event id lets receivers drop a repeat: delivery is at least once (ADR-0006).
    await sendWebhook(url, body, { headers: eventId === undefined ? {} : { 'x-apexmonitor-event-id': String(eventId) } });
  } catch (error) {
    if (error instanceof UnsafeWebhookError) throw new PermanentDeliveryError(error.message);
    throw error;
  }
}

export const defaultOutboxHandlers: Record<string, OutboxHandler> = {
  'alert.realtime': async ({ payload }) => {
    const p = payload as unknown as AlertRealtimePayload;
    eventBus.emit('alert.triggered', { alertRuleId: p.alertRuleId, projectId: p.projectId, message: p.message, severity: p.severity });
  },
  'alert.webhook': async ({ payload }) => {
    const p = payload as unknown as AlertWebhookPayload;
    const eventId = p.eventId ?? p.body.eventId;
    await postWebhook(p.url, { ...p.body, eventId }, eventId);
  },
  'alert.slack': async ({ payload }) => {
    const p = payload as unknown as { url: string; text: string; eventId?: number };
    await postWebhook(p.url, { text: p.text }, p.eventId);
  },
  'alert.email': async ({ payload }) => {
    const p = payload as unknown as Mail;
    await getMailTransport().send({ to: p.to, subject: p.subject, text: p.text });
  },
  // Calls (or in dry-run only records) an alert rule's remediation hook; see modules/alerts/remediation.ts.
  'alert.remediation': (message) => deliverRemediation(message),
  // Account emails (password reset, verification); written with the token they carry.
  'email.send': async ({ payload }) => {
    await getMailTransport().send(payload as unknown as Mail);
  },
};

const wakeListeners = new Set<() => void>();

/** Asks this process's relay to look for new rows now instead of at its next tick. */
export function wakeOutboxRelay(): void {
  wakeListeners.forEach((wake) => wake());
}

/**
 * Delivers outbox rows (ADR-0006). Runs in every replica; rows are claimed with SKIP LOCKED and
 * a lease, so each is delivered by one replica at a time. Failures retry with backoff.
 */
export class OutboxRelay {
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private again = false;
  private lastCleanup = 0;
  private readonly onWake = () => this.wake();

  constructor(
    private readonly handlers: Record<string, OutboxHandler> = defaultOutboxHandlers,
    private readonly store = new OutboxStore(),
  ) {}

  start(): void {
    wakeListeners.add(this.onWake);
    this.timer = setInterval(() => void this.runOnce(), OUTBOX_POLL_INTERVAL_MS);
    void this.runOnce();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    wakeListeners.delete(this.onWake);
  }

  isBusy(): boolean {
    return this.running;
  }

  wake(): void {
    if (!this.timer) return;
    if (this.running) this.again = true;
    else void this.runOnce();
  }

  /** Delivers everything due now (in batches). Returns how many rows were delivered. */
  async runOnce(): Promise<number> {
    if (this.running) {
      this.again = true;
      return 0;
    }
    this.running = true;
    let delivered = 0;
    try {
      do {
        this.again = false;
        for (;;) {
          const batch = await this.store.claim(BATCH_SIZE);
          for (const message of batch) if (await this.deliver(message)) delivered += 1;
          if (batch.length < BATCH_SIZE) break;
        }
      } while (this.again && this.timer);
      await this.cleanup();
    } catch (error) {
      console.error('❌ [Outbox] relay pass failed:', (error as Error).message);
    } finally {
      this.running = false;
    }
    return delivered;
  }

  private async deliver(message: OutboxMessage): Promise<boolean> {
    const handler = this.handlers[message.topic];
    try {
      if (!handler) throw new PermanentDeliveryError(`No handler for outbox topic ${message.topic}`);
      await handler(message);
      await this.store.markDelivered(message.id);
      return true;
    } catch (error) {
      const permanent = error instanceof PermanentDeliveryError;
      const outcome = await this.store.markFailed(message, (error as Error).message ?? String(error), permanent);
      const note = outcome === 'failed' ? 'giving up' : 'will retry';
      console.error(`[Outbox] ${message.topic} #${message.id} attempt ${message.attempts} failed (${note}): ${(error as Error).message}`);
      return false;
    }
  }

  private async cleanup(): Promise<void> {
    if (Date.now() - this.lastCleanup < CLEANUP_EVERY_MS) return;
    this.lastCleanup = Date.now();
    await this.store.deleteOldDelivered();
  }
}
