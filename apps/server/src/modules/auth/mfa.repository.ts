import type { PoolClient } from 'pg';
import { getPg } from '@infrastructure/db/postgres';
import type { Mail } from '@shared/net/mailer';

type Db = Pick<PoolClient, 'query'>;

export interface MfaUser {
  id: string;
  email: string;
  name: string;
  totp_secret_enc: string | null;
  totp_enabled_at: Date | null;
  totp_last_step: string | null;
}

/** Two-factor state on `users` and the recovery codes (migration 0018). */
export class MfaRepository {
  private get db() {
    return getPg();
  }

  async findUser(userId: string): Promise<MfaUser | undefined> {
    const { rows } = await this.db.query<MfaUser>(
      `SELECT id, email, name, totp_secret_enc, totp_enabled_at, totp_last_step FROM users WHERE id = $1`,
      [userId],
    );
    return rows[0];
  }

  async isEnabled(userId: string): Promise<boolean> {
    const { rows } = await this.db.query(`SELECT 1 FROM users WHERE id = $1 AND totp_enabled_at IS NOT NULL`, [userId]);
    return rows.length > 0;
  }

  /** Records `step` as used; false if that step (or a later one) was already used. */
  async claimStep(userId: string, step: number): Promise<boolean> {
    const { rowCount } = await this.db.query(
      `UPDATE users SET totp_last_step = $2 WHERE id = $1 AND (totp_last_step IS NULL OR totp_last_step < $2)`,
      [userId, step],
    );
    return (rowCount ?? 0) > 0;
  }

  async useRecoveryCode(userId: string, codeHash: string): Promise<boolean> {
    const { rowCount } = await this.db.query(
      `UPDATE mfa_recovery_codes SET used_at = NOW() WHERE user_id = $1 AND code_hash = $2 AND used_at IS NULL`,
      [userId, codeHash],
    );
    return (rowCount ?? 0) > 0;
  }

  async remainingRecoveryCodes(userId: string): Promise<number> {
    const { rows } = await this.db.query<{ n: string }>(
      `SELECT COUNT(*) AS n FROM mfa_recovery_codes WHERE user_id = $1 AND used_at IS NULL`,
      [userId],
    );
    return Number(rows[0].n);
  }

  /** Turns 2FA on (or replaces the codes) and queues the notice email, in one transaction. */
  async enable(userId: string, sealedSecret: string, step: number, codeHashes: string[], mail: Mail): Promise<void> {
    await this.tx(async (db) => {
      await db.query(`UPDATE users SET totp_secret_enc = $2, totp_enabled_at = NOW(), totp_last_step = $3 WHERE id = $1`, [
        userId,
        sealedSecret,
        step,
      ]);
      await this.replaceCodes(db, userId, codeHashes);
      await this.queueMail(db, mail);
    });
  }

  async replaceRecoveryCodes(userId: string, codeHashes: string[]): Promise<void> {
    await this.tx((db) => this.replaceCodes(db, userId, codeHashes));
  }

  async disable(userId: string, mail: Mail): Promise<void> {
    await this.tx(async (db) => {
      await db.query(`UPDATE users SET totp_secret_enc = NULL, totp_enabled_at = NULL, totp_last_step = NULL WHERE id = $1`, [userId]);
      await db.query(`DELETE FROM mfa_recovery_codes WHERE user_id = $1`, [userId]);
      await this.queueMail(db, mail);
    });
  }

  private async replaceCodes(db: Db, userId: string, codeHashes: string[]): Promise<void> {
    await db.query(`DELETE FROM mfa_recovery_codes WHERE user_id = $1`, [userId]);
    await db.query(`INSERT INTO mfa_recovery_codes (user_id, code_hash) SELECT $1, unnest($2::char(64)[])`, [userId, codeHashes]);
  }

  private async queueMail(db: Db, mail: Mail): Promise<void> {
    await db.query(`INSERT INTO outbox (topic, project_id, payload) VALUES ('email.send', NULL, $1)`, [JSON.stringify(mail)]);
  }

  private async tx<T>(fn: (db: Db) => Promise<T>): Promise<T> {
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
