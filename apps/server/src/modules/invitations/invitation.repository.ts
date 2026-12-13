import type { PoolClient } from 'pg';
import { getPg } from '@infrastructure/db/postgres';
import type { Mail } from '@shared/net/mailer';
import type { ProjectRole } from '@modules/users/dto/user.dto';

type Db = Pick<PoolClient, 'query'>;

export interface InvitationRow {
  id: string;
  project_id: string;
  email: string;
  role: ProjectRole;
  invited_by_name: string | null;
  expires_at: Date;
  created_at: Date;
}

export interface InvitationDetails extends InvitationRow {
  project_name: string;
}

const OPEN = `accepted_at IS NULL AND revoked_at IS NULL AND expires_at > NOW()`;

/** Project invitations (migration 0018). Owner-side calls run in the tenant scope; peek/accept do not. */
export class InvitationRepository {
  private get db() {
    return getPg();
  }

  async isMember(projectId: string, email: string): Promise<boolean> {
    const { rows } = await this.db.query(
      `SELECT 1 FROM project_members pm JOIN users u ON u.id = pm.user_id WHERE pm.project_id = $1 AND lower(u.email) = lower($2)`,
      [projectId, email],
    );
    return rows.length > 0;
  }

  async names(projectId: string, userId: string): Promise<{ projectName: string; inviterName: string | null }> {
    const { rows } = await this.db.query<{ project_name: string; inviter_name: string | null }>(
      `SELECT p.name AS project_name, (SELECT name FROM users WHERE id = $2) AS inviter_name FROM projects p WHERE p.id = $1`,
      [projectId, userId],
    );
    if (!rows[0]) throw new Error('PROJECT_NOT_FOUND');
    return { projectName: rows[0].project_name, inviterName: rows[0].inviter_name };
  }

  async countOpen(projectId: string): Promise<number> {
    const { rows } = await this.db.query<{ n: string }>(`SELECT COUNT(*) AS n FROM project_invitations WHERE project_id = $1 AND ${OPEN}`, [
      projectId,
    ]);
    return Number(rows[0].n);
  }

  /** Replaces any pending invitation for the address, records the new one and queues its email, atomically. */
  async create(input: {
    projectId: string;
    email: string;
    role: ProjectRole;
    invitedBy: string;
    tokenHash: string;
    expiresAt: Date;
    mail: Mail;
  }): Promise<InvitationRow> {
    return this.tx(async (db) => {
      await db.query(
        `UPDATE project_invitations SET revoked_at = NOW()
         WHERE project_id = $1 AND lower(email) = lower($2) AND accepted_at IS NULL AND revoked_at IS NULL`,
        [input.projectId, input.email],
      );
      const { rows } = await db.query<InvitationRow>(
        `INSERT INTO project_invitations (project_id, email, role, token_hash, invited_by, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id, project_id, email, role, expires_at, created_at,
                   (SELECT name FROM users WHERE id = $5) AS invited_by_name`,
        [input.projectId, input.email, input.role, input.tokenHash, input.invitedBy, input.expiresAt],
      );
      await db.query(`INSERT INTO outbox (topic, project_id, payload) VALUES ('email.send', $1, $2)`, [
        input.projectId,
        JSON.stringify(input.mail),
      ]);
      return rows[0];
    });
  }

  async listOpen(projectId: string): Promise<InvitationRow[]> {
    const { rows } = await this.db.query<InvitationRow>(
      `SELECT i.id, i.project_id, i.email, i.role, u.name AS invited_by_name, i.expires_at, i.created_at
       FROM project_invitations i LEFT JOIN users u ON u.id = i.invited_by
       WHERE i.project_id = $1 AND ${OPEN.replace(/(accepted_at|revoked_at|expires_at)/g, 'i.$1')}
       ORDER BY i.created_at DESC`,
      [projectId],
    );
    return rows;
  }

  async revoke(projectId: string, id: number): Promise<boolean> {
    const { rowCount } = await this.db.query(
      `UPDATE project_invitations SET revoked_at = NOW() WHERE project_id = $1 AND id = $2 AND accepted_at IS NULL AND revoked_at IS NULL`,
      [projectId, id],
    );
    return (rowCount ?? 0) > 0;
  }

  async peek(tokenHash: string): Promise<InvitationDetails | undefined> {
    const { rows } = await this.db.query<InvitationDetails>(
      `SELECT i.id, i.project_id, p.name AS project_name, i.email, i.role, u.name AS invited_by_name, i.expires_at, i.created_at
       FROM project_invitations i JOIN projects p ON p.id = i.project_id LEFT JOIN users u ON u.id = i.invited_by
       WHERE i.token_hash = $1 AND ${OPEN.replace(/(accepted_at|revoked_at|expires_at)/g, 'i.$1')}`,
      [tokenHash],
    );
    return rows[0];
  }

  /**
   * Accepts for `user` if the invitation is open and addressed to their email. Adds the membership
   * (an existing one keeps its role, so an owner is never demoted), and marks the address
   * confirmed: the link reached that mailbox, the same proof a verification link gives.
   */
  async accept(
    tokenHash: string,
    user: { id: string },
  ): Promise<{ status: 'accepted'; projectId: string; projectName: string; role: ProjectRole } | { status: 'invalid' | 'wrong_email' }> {
    return this.tx(async (db) => {
      const { rows } = await db.query<{ id: string; project_id: string; email: string; role: ProjectRole; project_name: string }>(
        `SELECT i.id, i.project_id, i.email, i.role, p.name AS project_name
         FROM project_invitations i JOIN projects p ON p.id = i.project_id
         WHERE i.token_hash = $1 AND ${OPEN.replace(/(accepted_at|revoked_at|expires_at)/g, 'i.$1')}
         FOR UPDATE OF i`,
        [tokenHash],
      );
      const inv = rows[0];
      if (!inv) return { status: 'invalid' as const };
      const { rows: match } = await db.query(`SELECT 1 FROM users WHERE id = $1 AND lower(email) = lower($2)`, [user.id, inv.email]);
      if (match.length === 0) return { status: 'wrong_email' as const };
      await db.query(
        `INSERT INTO project_members (project_id, user_id, role) VALUES ($1, $2, $3) ON CONFLICT (project_id, user_id) DO NOTHING`,
        [inv.project_id, user.id, inv.role],
      );
      await db.query(`UPDATE project_invitations SET accepted_at = NOW(), accepted_by = $2 WHERE id = $1`, [inv.id, user.id]);
      await db.query(`UPDATE users SET email_verified_at = COALESCE(email_verified_at, NOW()) WHERE id = $1`, [user.id]);
      return { status: 'accepted' as const, projectId: inv.project_id, projectName: inv.project_name, role: inv.role };
    });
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
