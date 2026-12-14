import { getPg } from '@infrastructure/db/postgres';

export interface SessionRow {
  id: string;
  user_id: string;
  user_agent: string | null;
  created_at: Date;
  last_used_at: Date;
  expires_at: Date;
  revoked_at: Date | null;
}

/** `user_sessions` (migration 0020): one row per sign-in on a device. */
export class SessionRepository {
  private get db() {
    return getPg();
  }

  async create(s: { id: string; userId: string; userAgent: string | null; expiresAt: Date }): Promise<void> {
    await this.db.query(`INSERT INTO user_sessions (id, user_id, user_agent, expires_at) VALUES ($1, $2, $3, $4)`, [
      s.id,
      s.userId,
      s.userAgent,
      s.expiresAt,
    ]);
  }

  /** The session if it is still live (not revoked, not expired). */
  async findLive(id: string): Promise<SessionRow | undefined> {
    const { rows } = await this.db.query<SessionRow>(
      `SELECT * FROM user_sessions WHERE id = $1 AND revoked_at IS NULL AND expires_at > NOW()`,
      [id],
    );
    return rows[0];
  }

  /** A refresh: marks the session used now and slides its expiry. */
  async touch(id: string, expiresAt: Date): Promise<void> {
    await this.db.query(`UPDATE user_sessions SET last_used_at = NOW(), expires_at = $2 WHERE id = $1`, [id, expiresAt]);
  }

  async listLive(userId: string): Promise<SessionRow[]> {
    const { rows } = await this.db.query<SessionRow>(
      `SELECT * FROM user_sessions WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > NOW()
        ORDER BY last_used_at DESC LIMIT 100`,
      [userId],
    );
    return rows;
  }

  /**
   * Ends sessions of `userId`: one (`only`), all but one (`except`), or all. Revoked rows also
   * expire now, so the retention job removes them with the expired ones. Returns the ids ended.
   */
  async revoke(userId: string, which: { only?: string; except?: string } = {}): Promise<string[]> {
    const { rows } = await this.db.query<{ id: string }>(
      `UPDATE user_sessions SET revoked_at = NOW(), expires_at = LEAST(expires_at, NOW())
        WHERE user_id = $1 AND revoked_at IS NULL
          AND ($2::text IS NULL OR id = $2)
          AND ($3::text IS NULL OR id <> $3)
        RETURNING id`,
      [userId, which.only ?? null, which.except ?? null],
    );
    return rows.map((r) => r.id);
  }
}
