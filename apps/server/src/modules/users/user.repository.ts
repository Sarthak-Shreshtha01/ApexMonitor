import { LOG_RETENTION_DAYS } from '@shared/constants/retention';
import { sqlEffectiveTier } from '@shared/rate-limit/ingest-limit';
import type { PoolClient } from 'pg';
import { getPg } from '@infrastructure/db/postgres';

interface CreateUserWithDefaultProjectInput {
  id: string;
  email: string;
  passwordHash: string;
  name: string;
  company?: string;
  jobTitle?: string;
  timezone?: string;
  defaultProjectId: string;
  defaultProjectName: string;
  /** Set when the address is already proven (OAuth sign-in). */
  emailVerified?: boolean;
}

export interface UserProjectRecord {
  id: string;
  name: string;
  owner_user_id: string;
  plan: string;
  rate_limit_rpm: number;
  log_retention_days: number;
  /** The owner's subscription tier; null when they have no subscription row (FREE). */
  owner_plan_tier: string | null;
  owner_plan_expires_at: Date | null;
  role: string;
  created_at: string;
  updated_at: string;
}

export class UserRepository {
  private get db() {
    return getPg();
  }

  /** `withinTransaction` runs before COMMIT, for writes that must happen with the sign-up (the verification email). */
  async createUserWithDefaultProject(
    input: CreateUserWithDefaultProjectInput,
    withinTransaction?: (client: PoolClient) => Promise<unknown>,
  ): Promise<void> {
    const client = await this.db.connect();

    try {
      await client.query('BEGIN');

      await client.query(
        `INSERT INTO users (id, email, password_hash, name, company, job_title, timezone, email_verified_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, CASE WHEN $8 THEN NOW() END)`,
        [
          input.id,
          input.email,
          input.passwordHash,
          input.name,
          input.company ?? null,
          input.jobTitle ?? null,
          input.timezone ?? null,
          input.emailVerified === true,
        ],
      );

      await client.query(
        `INSERT INTO projects (id, name, owner_user_id, plan, rate_limit_rpm, log_retention_days)
         VALUES ($1, $2, $3, 'free', 60000, $4)`,
        [input.defaultProjectId, input.defaultProjectName, input.id, LOG_RETENTION_DAYS],
      );

      await client.query(
        `INSERT INTO project_members (project_id, user_id, role) VALUES ($1, $2, 'owner')
         ON CONFLICT (project_id, user_id) DO NOTHING`,
        [input.defaultProjectId, input.id],
      );

      if (withinTransaction) await withinTransaction(client);

      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async createUser(id: string, email: string, passwordHash: string, name: string, company?: string, jobTitle?: string, timezone?: string) {
    await this.db.query(
      `INSERT INTO users (id, email, password_hash, name, company, job_title, timezone)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [id, email, passwordHash, name, company ?? null, jobTitle ?? null, timezone ?? null],
    );
  }

  async findByEmail(email: string) {
    const { rows } = await this.db.query(`SELECT * FROM users WHERE email = $1`, [email]);
    return rows[0];
  }

  async listProjectsByUserId(userId: string): Promise<UserProjectRecord[]> {
    const { rows } = await this.db.query(
      `SELECT
         p.id,
         p.name,
         p.owner_user_id,
         p.plan,
         p.rate_limit_rpm,
         p.log_retention_days,
         ${sqlEffectiveTier('s')} AS owner_plan_tier,
         CASE WHEN ${sqlEffectiveTier('s')} = 'PRO' THEN s.current_period_end END AS owner_plan_expires_at,
         pm.role,
         p.created_at,
         p.updated_at
       FROM project_members pm
       INNER JOIN projects p ON p.id = pm.project_id
       LEFT JOIN subscriptions s ON s.user_id = p.owner_user_id
       WHERE pm.user_id = $1
       ORDER BY p.created_at ASC`,
      [userId],
    );

    return rows;
  }

  /** Renames a project; returns the previous name, or null when it doesn't exist. */
  async renameProject(projectId: string, name: string): Promise<string | null> {
    const { rows } = await this.db.query(
      `UPDATE projects p SET name = $2, updated_at = NOW()
         FROM projects old
        WHERE p.id = $1 AND old.id = p.id
        RETURNING old.name AS previous_name`,
      [projectId, name],
    );
    return rows[0]?.previous_name ?? null;
  }

  async createProjectForUser(userId: string, projectId: string, projectName: string): Promise<void> {
    const client = await this.db.connect();

    try {
      await client.query('BEGIN');

      await client.query(
        `INSERT INTO projects (id, name, owner_user_id, plan, rate_limit_rpm, log_retention_days)
         VALUES ($1, $2, $3, 'free', 60000, $4)`,
        [projectId, projectName, userId, LOG_RETENTION_DAYS],
      );

      await client.query(
        `INSERT INTO project_members (project_id, user_id, role) VALUES ($1, $2, 'owner')
         ON CONFLICT (project_id, user_id) DO NOTHING`,
        [projectId, userId],
      );

      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async findById(userId: string) {
    const { rows } = await this.db.query(
      `SELECT id, email, name, company, job_title, timezone, email_verified_at, totp_enabled_at, created_at FROM users WHERE id = $1`,
      [userId],
    );
    return rows[0];
  }

  async updateProfile(userId: string, name: string, email: string, company?: string, jobTitle?: string, timezone?: string) {
    const { rows } = await this.db.query(
      `UPDATE users
       SET name = $1,
           email = $2::varchar,
           company = $3,
           job_title = $4,
           timezone = $5,
           -- a new address is unverified until its own link is followed
           email_verified_at = CASE WHEN email = $2::varchar THEN email_verified_at ELSE NULL END,
           updated_at = NOW()
       WHERE id = $6
       RETURNING id, email, name, company, job_title, timezone, email_verified_at, totp_enabled_at, created_at`,
      [name, email, company ?? null, jobTitle ?? null, timezone ?? null, userId],
    );
    return rows[0];
  }

  async listProjectMembers(projectId: string) {
    const { rows } = await this.db.query(
      `SELECT pm.user_id, u.name, u.email, pm.role, u.created_at
       FROM project_members pm
       JOIN users u ON u.id = pm.user_id
       WHERE pm.project_id = $1
       ORDER BY u.created_at ASC`,
      [projectId],
    );
    return rows;
  }

  async getProjectMember(projectId: string, userId: string) {
    const { rows } = await this.db.query(
      `SELECT pm.user_id, u.name, u.email, pm.role, u.created_at
       FROM project_members pm
       JOIN users u ON u.id = pm.user_id
       WHERE pm.project_id = $1 AND pm.user_id = $2`,
      [projectId, userId],
    );
    return rows[0];
  }

  async addProjectMember(projectId: string, userId: string, role: string) {
    const { rows } = await this.db.query(
      `INSERT INTO project_members (project_id, user_id, role) VALUES ($1, $2, $3)
       ON CONFLICT (project_id, user_id) DO UPDATE SET role = EXCLUDED.role
       RETURNING user_id, role`,
      [projectId, userId, role],
    );
    return rows[0];
  }

  /**
   * Changes a member's role. The project's billing owner stays an owner (checked in the same
   * statement, so a concurrent billing change can't slip between check and write): undefined then.
   */
  async updateMemberRole(projectId: string, userId: string, role: string) {
    const { rows } = await this.db.query(
      `UPDATE project_members SET role = $1 WHERE project_id = $2 AND user_id = $3
          AND ($1 = 'owner' OR user_id <> (SELECT owner_user_id FROM projects WHERE id = $2))
       RETURNING user_id, role`,
      [role, projectId, userId],
    );
    return rows[0];
  }

  /** Removes a member, never the project's billing owner. False if nothing was removed. */
  async removeMember(projectId: string, userId: string): Promise<boolean> {
    const { rowCount } = await this.db.query(
      `DELETE FROM project_members WHERE project_id = $1 AND user_id = $2
          AND user_id <> (SELECT owner_user_id FROM projects WHERE id = $1)`,
      [projectId, userId],
    );
    return (rowCount ?? 0) > 0;
  }

  /**
   * Bills the project to `toUserId` (KI-7), only if it is still billed to `fromUserId` and the new
   * payer is an owner of it, in one statement. False if either condition no longer holds.
   */
  async changeBillingOwner(projectId: string, fromUserId: string, toUserId: string): Promise<boolean> {
    const { rowCount } = await this.db.query(
      `UPDATE projects SET owner_user_id = $3, updated_at = NOW()
        WHERE id = $1 AND owner_user_id = $2
          AND EXISTS (SELECT 1 FROM project_members WHERE project_id = $1 AND user_id = $3 AND role = 'owner')`,
      [projectId, fromUserId, toUserId],
    );
    return (rowCount ?? 0) > 0;
  }
}
