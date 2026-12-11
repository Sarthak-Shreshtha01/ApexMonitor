import { getPg } from '@infrastructure/db/postgres';

/**
 * Transactional outbox (ADR-0006). Rows are inserted in the same statement/transaction as the
 * write they follow (see AlertsRepository.transition) and delivered by `OutboxRelay`.
 */
export type OutboxTopic = 'alert.realtime' | 'alert.webhook' | 'email.send';

export interface OutboxMessage {
  id: number;
  topic: string;
  projectId: string | null;
  payload: Record<string, unknown>;
  /** Including the attempt being made now. */
  attempts: number;
}

/** Retry policy: 30 s, 1 min, 2 min … capped at 1 h; 10 attempts span about 3 hours. */
export const OUTBOX_MAX_ATTEMPTS = 10;
export const OUTBOX_LEASE_SECONDS = 60;
export const OUTBOX_KEEP_DELIVERED_DAYS = 7;
export const outboxRetryDelaySeconds = (attempts: number): number => Math.min(30 * 2 ** Math.max(0, attempts - 1), 3600);

/** A failure that retrying cannot fix (e.g. a webhook URL the SSRF guard refuses). */
export class PermanentDeliveryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PermanentDeliveryError';
  }
}

export class OutboxStore {
  private get db() {
    return getPg();
  }

  /**
   * Claims up to `limit` due rows for this replica: sets a lease and counts the attempt.
   * SKIP LOCKED + the lease mean two replicas never hold the same row; a replica that dies
   * mid-delivery loses its lease after OUTBOX_LEASE_SECONDS and another one retries.
   */
  async claim(limit: number): Promise<OutboxMessage[]> {
    const { rows } = await this.db.query(
      `UPDATE outbox o
          SET locked_until = NOW() + make_interval(secs => $2), attempts = o.attempts + 1
        WHERE o.id IN (
              SELECT id FROM outbox
               WHERE delivered_at IS NULL AND failed_at IS NULL
                 AND available_at <= NOW()
                 AND (locked_until IS NULL OR locked_until < NOW())
               ORDER BY available_at, id
               LIMIT $1
               FOR UPDATE SKIP LOCKED)
        RETURNING o.id, o.topic, o.project_id, o.payload, o.attempts`,
      [limit, OUTBOX_LEASE_SECONDS],
    );
    return rows
      .map((r) => ({ id: Number(r.id), topic: r.topic, projectId: r.project_id, payload: r.payload, attempts: Number(r.attempts) }))
      .sort((a, b) => a.id - b.id);
  }

  async markDelivered(id: number): Promise<void> {
    await this.db.query(`UPDATE outbox SET delivered_at = NOW(), locked_until = NULL, last_error = NULL WHERE id = $1`, [id]);
  }

  /** Schedules the next attempt, or gives up when attempts are exhausted or the error is permanent. */
  async markFailed(message: OutboxMessage, error: string, permanent: boolean): Promise<'retry' | 'failed'> {
    const giveUp = permanent || message.attempts >= OUTBOX_MAX_ATTEMPTS;
    if (giveUp) {
      await this.db.query(`UPDATE outbox SET failed_at = NOW(), locked_until = NULL, last_error = $2 WHERE id = $1`, [
        message.id,
        error.slice(0, 2000),
      ]);
      return 'failed';
    }
    await this.db.query(
      `UPDATE outbox SET available_at = NOW() + make_interval(secs => $3), locked_until = NULL, last_error = $2 WHERE id = $1`,
      [message.id, error.slice(0, 2000), outboxRetryDelaySeconds(message.attempts)],
    );
    return 'retry';
  }

  /** Deletes delivered rows older than OUTBOX_KEEP_DELIVERED_DAYS. Failed rows are kept for inspection. */
  async deleteOldDelivered(): Promise<number> {
    const { rowCount } = await this.db.query(`DELETE FROM outbox WHERE delivered_at < NOW() - make_interval(days => $1)`, [
      OUTBOX_KEEP_DELIVERED_DAYS,
    ]);
    return rowCount ?? 0;
  }
}
