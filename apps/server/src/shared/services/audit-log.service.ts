import { getPg } from '@infrastructure/db/postgres';
import { logger } from '@shared/utils/logger';

export interface AuditEventInput {
  actorUserId?: string | null;
  projectId?: string | null;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  metadata?: Record<string, unknown>;
  ipAddress?: string | null;
  userAgent?: string | null;
}

export interface AuditEventView {
  id: number;
  action: string;
  resourceType: string;
  resourceId: string | null;
  metadata: Record<string, unknown>;
  ipAddress: string | null;
  createdAt: string;
  actor: { id: string; name: string; email: string } | null;
}

export class AuditLogService {
  private get db() {
    return getPg();
  }

  async record(event: AuditEventInput): Promise<void> {
    await this.db.query(
      `INSERT INTO audit_logs (
         actor_user_id,
         project_id,
         action,
         resource_type,
         resource_id,
         metadata,
         ip_address,
         user_agent
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        event.actorUserId ?? null,
        event.projectId ?? null,
        event.action,
        event.resourceType,
        event.resourceId ?? null,
        event.metadata ?? {},
        event.ipAddress ?? null,
        event.userAgent ?? null,
      ],
    );
  }

  /**
   * A project's change history, newest first, for its owners. Reads (`*_listed`) are left out:
   * the page is about who changed what. `before` is the id to continue after (keyset paging).
   */
  async listForProject(
    projectId: string,
    opts: { before?: number; limit: number },
  ): Promise<{ events: AuditEventView[]; nextBefore: number | null }> {
    const { rows } = await this.db.query(
      `SELECT a.id, a.action, a.resource_type, a.resource_id, a.metadata, a.ip_address, a.created_at,
              u.id AS actor_id, u.name AS actor_name, u.email AS actor_email
         FROM audit_logs a
         LEFT JOIN users u ON u.id = a.actor_user_id
        WHERE a.project_id = $1
          AND a.action NOT LIKE '%\\_listed'
          AND ($2::bigint IS NULL OR a.id < $2)
        ORDER BY a.id DESC
        LIMIT $3`,
      [projectId, opts.before ?? null, opts.limit + 1],
    );
    const page = rows.slice(0, opts.limit);
    return {
      events: page.map((r) => ({
        id: Number(r.id),
        action: r.action,
        resourceType: r.resource_type,
        resourceId: r.resource_id,
        metadata: r.metadata ?? {},
        ipAddress: r.ip_address,
        createdAt: new Date(r.created_at).toISOString(),
        actor: r.actor_id ? { id: r.actor_id, name: r.actor_name, email: r.actor_email } : null,
      })),
      nextBefore: rows.length > opts.limit ? Number(page[page.length - 1].id) : null,
    };
  }

  async recordSafe(event: AuditEventInput): Promise<void> {
    try {
      await this.record(event);
    } catch (error) {
      logger.warn({ error, event }, 'Failed to write audit log');
    }
  }
}

export const auditLogService = new AuditLogService();
