import type { PoolClient } from 'pg';
import { getPg } from '@infrastructure/db/postgres';
import type { Mail } from '@shared/net/mailer';

export type AccountTokenPurpose = 'password_reset' | 'email_verification';

/** How long a link works. A reset is short-lived; a verification link waits a day. */
export const ACCOUNT_TOKEN_TTL_MINUTES: Record<AccountTokenPurpose, number> = {
  password_reset: 60,
  email_verification: 24 * 60,
};

/** Per user and purpose: one email a minute, five an hour. Beyond that requests are dropped quietly. */
export const ACCOUNT_EMAILS_PER_HOUR = 5;

export interface AccountUser {
  id: string;
  email: string;
  name: string;
  email_verified_at: Date | null;
  password_changed_at: Date | null;
}

type Db = Pick<PoolClient, 'query'>;

/** Password-reset and verification tokens (migration 0015). Only SHA-256 hashes are stored. */
export class AccountRepository {
  private get db() {
    return getPg();
  }

  /** Exact match first; otherwise a case-insensitive match if exactly one account has it. */
  async findUserByEmail(email: string): Promise<AccountUser | undefined> {
    const { rows } = await this.db.query<AccountUser>(
      `SELECT id, email, name, email_verified_at, password_changed_at FROM users
        WHERE email = $1 OR LOWER(email) = LOWER($1)
        ORDER BY (email = $1) DESC LIMIT 2`,
      [email],
    );
    if (rows[0]?.email === email) return rows[0];
    return rows.length === 1 ? rows[0] : undefined;
  }

  async findUserById(userId: string): Promise<AccountUser | undefined> {
    const { rows } = await this.db.query<AccountUser>(
      `SELECT id, email, name, email_verified_at, password_changed_at FROM users WHERE id = $1`,
      [userId],
    );
    return rows[0];
  }

  /**
   * Issues a token and queues its email in one transaction (ADR-0006): older open links of the
   * same purpose stop working. Returns false, issuing nothing, when the user is over the throttle.
   * Pass `client` to join a transaction the caller already started (e.g. sign-up).
   */
  async issue(
    input: { userId: string; email: string; purpose: AccountTokenPurpose; tokenHash: string; mail: Mail },
    client?: Db,
  ): Promise<boolean> {
    const run = async (db: Db) => {
      const { rows } = await db.query<{ last_minute: string; last_hour: string }>(
        `SELECT COUNT(*) FILTER (WHERE created_at > NOW() - INTERVAL '1 minute') AS last_minute, COUNT(*) AS last_hour
           FROM account_tokens
          WHERE user_id = $1 AND purpose = $2 AND created_at > NOW() - INTERVAL '1 hour'`,
        [input.userId, input.purpose],
      );
      if (Number(rows[0].last_minute) > 0 || Number(rows[0].last_hour) >= ACCOUNT_EMAILS_PER_HOUR) return false;

      await db.query(`UPDATE account_tokens SET used_at = NOW() WHERE user_id = $1 AND purpose = $2 AND used_at IS NULL`, [
        input.userId,
        input.purpose,
      ]);
      await db.query(
        `INSERT INTO account_tokens (user_id, purpose, token_hash, email, expires_at)
         VALUES ($1, $2, $3, $4, NOW() + make_interval(mins => $5))`,
        [input.userId, input.purpose, input.tokenHash, input.email, ACCOUNT_TOKEN_TTL_MINUTES[input.purpose]],
      );
      await db.query(`INSERT INTO outbox (topic, project_id, payload) VALUES ('email.send', NULL, $1)`, [JSON.stringify(input.mail)]);
      return true;
    };
    return client ? run(client) : this.inTransaction(run);
  }

  /** The open, unexpired token with this hash, without using it up. */
  async peek(purpose: AccountTokenPurpose, tokenHash: string): Promise<{ user_id: string; email: string } | undefined> {
    const { rows } = await this.db.query(
      `SELECT user_id, email FROM account_tokens
        WHERE token_hash = $1 AND purpose = $2 AND used_at IS NULL AND expires_at > NOW()`,
      [tokenHash, purpose],
    );
    return rows[0];
  }

  /**
   * Uses the token up and sets the new password, in one transaction. The UPDATE … RETURNING
   * makes concurrent uses of one link race safely: only one of them gets the row. Every other
   * open reset link of the user stops working; refresh tokens issued before now are refused.
   * Returns false when the link was invalid, expired or already used.
   */
  async resetPassword(tokenHash: string, passwordHash: string): Promise<{ userId: string } | null> {
    return this.inTransaction(async (db) => {
      const token = await this.consume(db, 'password_reset', tokenHash);
      if (!token) return null;
      await db.query(
        `UPDATE users
            SET password_hash = $2,
                password_changed_at = NOW(),
                -- following an emailed link proves the address, if it is still the account's
                email_verified_at = CASE WHEN email = $3 THEN COALESCE(email_verified_at, NOW()) ELSE email_verified_at END,
                updated_at = NOW()
          WHERE id = $1`,
        [token.user_id, passwordHash, token.email],
      );
      await db.query(`UPDATE account_tokens SET used_at = NOW() WHERE user_id = $1 AND purpose = 'password_reset' AND used_at IS NULL`, [
        token.user_id,
      ]);
      return { userId: token.user_id };
    });
  }

  /** Marks the address the link was sent to as verified. Null if the link is bad or the email changed since. */
  async verifyEmail(tokenHash: string): Promise<{ userId: string } | null> {
    return this.inTransaction(async (db) => {
      const token = await this.consume(db, 'email_verification', tokenHash);
      if (!token) return null;
      const { rows } = await db.query(
        `UPDATE users SET email_verified_at = COALESCE(email_verified_at, NOW()) WHERE id = $1 AND email = $2 RETURNING id`,
        [token.user_id, token.email],
      );
      if (rows.length === 0) throw new RollbackSignal();
      return { userId: token.user_id };
    }).catch((error) => {
      if (error instanceof RollbackSignal) return null;
      throw error;
    });
  }

  private async consume(db: Db, purpose: AccountTokenPurpose, tokenHash: string): Promise<{ user_id: string; email: string } | undefined> {
    const { rows } = await db.query(
      `UPDATE account_tokens SET used_at = NOW()
        WHERE token_hash = $1 AND purpose = $2 AND used_at IS NULL AND expires_at > NOW()
        RETURNING user_id, email`,
      [tokenHash, purpose],
    );
    return rows[0];
  }

  private async inTransaction<T>(fn: (db: Db) => Promise<T>): Promise<T> {
    const client = await this.db.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}

/** Thrown inside a transaction to roll it back without it being an error. */
class RollbackSignal extends Error {}
