import { ingestLimitForTier, normalizeTier } from '@shared/rate-limit/ingest-limit';
import { hashPassword, verifyPassword } from '@shared/auth/passwords';
import crypto from 'crypto';
import { signAccessToken } from '@shared/auth/tokens';
import { getRedis } from '@infrastructure/redis';
import { UserProjectRecord, UserRepository } from './user.repository';
import { AccountRepository } from '@modules/auth/account.repository';
import { accountMail, newAccountToken } from '@modules/auth/account.service';
import { RegisterRequest, LoginRequest } from './dto/user.dto';
import type { ProjectRole } from './dto/user.dto';

interface AuthUser {
  id: string;
  email: string;
  name: string;
}

/**
 * A proven identity. No refresh token here: one exists only for a recorded session, opened by the
 * controller with SessionService.open (after the second factor, when that is on).
 */
interface AuthResult {
  user: AuthUser;
  accessToken: string;
  token: string;
}

export interface UserProjectSummary {
  id: string;
  name: string;
  ownerUserId: string;
  role: string;
  plan: string;
  /** End of the paid period while on PRO (ISO), else null. */
  planExpiresAt: string | null;
  rateLimitRpm: number;
  logRetentionDays: number;
  createdAt: string;
  updatedAt: string;
}

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  company: string | null;
  jobTitle: string | null;
  timezone: string | null;
  /** When the current address was confirmed through an emailed link; null until then. */
  emailVerifiedAt: string | null;
  twoFactorEnabled: boolean;
  createdAt: string;
}

export interface ProjectMember {
  userId: string;
  name: string;
  email: string;
  role: string;
  createdAt: string;
}

export class UserService {
  private repo = new UserRepository();
  private accounts = new AccountRepository();

  async register(data: RegisterRequest): Promise<AuthResult> {
    const existing = await this.repo.findByEmail(data.email);
    if (existing) throw new Error('EMAIL_IN_USE');

    const userId = `usr_${crypto.randomBytes(16).toString('hex')}`;
    const hash = await hashPassword(data.password);

    const defaultProjectId = this.generateProjectId();
    const defaultProjectName = this.buildDefaultProjectName(data.name);

    // The verification email is queued with the account (outbox, ADR-0006): no account without it.
    const verification = newAccountToken();
    await this.repo.createUserWithDefaultProject(
      {
        id: userId,
        email: data.email,
        passwordHash: hash,
        name: data.name,
        company: data.company,
        jobTitle: data.jobTitle,
        timezone: data.timezone,
        defaultProjectId,
        defaultProjectName,
      },
      (client) =>
        this.accounts.issue(
          {
            userId,
            email: data.email,
            purpose: 'email_verification',
            tokenHash: verification.hash,
            mail: accountMail('email_verification', data.email, data.name, verification.token),
          },
          client,
        ),
    );

    return this.buildAuthResult({ id: userId, email: data.email, name: data.name });
  }

  async login(data: LoginRequest): Promise<AuthResult> {
    const user = await this.repo.findByEmail(data.email);
    if (!user) throw new Error('INVALID_CREDENTIALS');

    const isValid = await verifyPassword(user.password_hash, data.password);
    if (!isValid) throw new Error('INVALID_CREDENTIALS');

    return this.buildAuthResult({ id: user.id, email: user.email, name: user.name });
  }

  async listProjects(userId: string): Promise<UserProjectSummary[]> {
    const records = await this.repo.listProjectsByUserId(userId);
    return records.map((record) => this.mapProjectRecord(record));
  }

  async createProject(userId: string, name: string): Promise<UserProjectSummary> {
    const projectId = this.generateProjectId();
    const normalizedName = name.trim();
    await this.repo.createProjectForUser(userId, projectId, normalizedName);

    const projects = await this.repo.listProjectsByUserId(userId);
    const created = projects.find((project) => project.id === projectId);

    if (!created) {
      throw new Error('PROJECT_CREATE_FAILED');
    }

    return this.mapProjectRecord(created);
  }

  /** Owners only (checked by requireProjectAccess on the route). */
  async renameProject(userId: string, projectId: string, name: string): Promise<{ project: UserProjectSummary; previousName: string }> {
    const previousName = await this.repo.renameProject(projectId, name.trim());
    if (previousName === null) throw new Error('PROJECT_NOT_FOUND');
    const project = (await this.repo.listProjectsByUserId(userId)).find((record) => record.id === projectId);
    if (!project) throw new Error('PROJECT_NOT_FOUND');
    return { project: this.mapProjectRecord(project), previousName };
  }

  async getProfile(userId: string): Promise<UserProfile> {
    const user = await this.repo.findById(userId);
    if (!user) throw new Error('USER_NOT_FOUND');

    return {
      id: user.id,
      email: user.email,
      name: user.name,
      company: user.company ?? null,
      jobTitle: user.job_title ?? null,
      timezone: user.timezone ?? null,
      emailVerifiedAt: user.email_verified_at ? new Date(user.email_verified_at).toISOString() : null,
      twoFactorEnabled: Boolean(user.totp_enabled_at),
      createdAt: user.created_at,
    };
  }

  async updateProfile(
    userId: string,
    name: string,
    email: string,
    company?: string,
    jobTitle?: string,
    timezone?: string,
  ): Promise<UserProfile> {
    const existing = await this.repo.findByEmail(email);
    if (existing && existing.id !== userId) {
      throw new Error('EMAIL_IN_USE');
    }

    const user = await this.repo.updateProfile(userId, name, email, company, jobTitle, timezone);
    if (!user) throw new Error('USER_NOT_FOUND');

    return {
      id: user.id,
      email: user.email,
      name: user.name,
      company: user.company ?? null,
      jobTitle: user.job_title ?? null,
      timezone: user.timezone ?? null,
      emailVerifiedAt: user.email_verified_at ? new Date(user.email_verified_at).toISOString() : null,
      twoFactorEnabled: Boolean(user.totp_enabled_at),
      createdAt: user.created_at,
    };
  }

  async loginOrRegisterOAuthUser(input: {
    email: string;
    name: string;
    company?: string;
    jobTitle?: string;
    timezone?: string;
  }): Promise<AuthResult> {
    let user = await this.repo.findByEmail(input.email);

    if (!user) {
      const userId = `usr_${crypto.randomBytes(16).toString('hex')}`;
      const randomPassword = crypto.randomBytes(32).toString('hex');
      const hash = await hashPassword(randomPassword);

      const defaultProjectId = this.generateProjectId();
      const defaultProjectName = this.buildDefaultProjectName(input.name);

      await this.repo.createUserWithDefaultProject({
        id: userId,
        email: input.email,
        passwordHash: hash,
        name: input.name,
        company: input.company,
        jobTitle: input.jobTitle,
        timezone: input.timezone,
        defaultProjectId,
        defaultProjectName,
        emailVerified: true, // the provider confirmed the address
      });

      user = await this.repo.findByEmail(input.email);
    }

    return this.buildAuthResult({ id: user.id, email: user.email, name: user.name });
  }

  async listProjectMembers(userId: string, projectId: string): Promise<ProjectMember[]> {
    // Check if user has access to project
    const projects = await this.repo.listProjectsByUserId(userId);
    if (!projects.find((p) => p.id === projectId)) {
      throw new Error('PROJECT_ACCESS_DENIED');
    }

    const members = await this.repo.listProjectMembers(projectId);
    return members.map((m) => ({
      userId: m.user_id,
      name: m.name,
      email: m.email,
      role: m.role,
      createdAt: m.created_at,
    }));
  }

  async addProjectMember(userId: string, projectId: string, memberEmail: string, role: ProjectRole): Promise<ProjectMember> {
    // Check if user is project owner
    const projects = await this.repo.listProjectsByUserId(userId);
    const project = projects.find((p) => p.id === projectId);
    if (!project || project.role !== 'owner') {
      throw new Error('PROJECT_ACCESS_DENIED');
    }

    // Check if member exists
    const member = await this.repo.findByEmail(memberEmail);
    if (!member) {
      throw new Error('USER_NOT_FOUND');
    }

    // Add member to project
    await this.repo.addProjectMember(projectId, member.id, role);

    const result = await this.repo.getProjectMember(projectId, member.id);
    return {
      userId: result.user_id,
      name: result.name,
      email: result.email,
      role: result.role,
      createdAt: result.created_at,
    };
  }

  async updateMemberRole(userId: string, projectId: string, memberId: string, role: ProjectRole): Promise<ProjectMember> {
    // Check if user is project owner
    const projects = await this.repo.listProjectsByUserId(userId);
    const project = projects.find((p) => p.id === projectId);
    if (!project || project.role !== 'owner') {
      throw new Error('PROJECT_ACCESS_DENIED');
    }

    // A project must keep at least one owner, or nobody can manage it any more.
    if (role !== 'owner') {
      const owners = (await this.repo.listProjectMembers(projectId)).filter((m) => m.role === 'owner');
      if (owners.length === 1 && owners[0].user_id === memberId) {
        throw new Error('CANNOT_DEMOTE_LAST_OWNER');
      }
      // The project is billed to its billing owner, who must stay an owner (KI-7).
      if (project.owner_user_id === memberId) throw new Error('BILLING_OWNER_MUST_CHANGE_FIRST');
    }

    const updated = await this.repo.updateMemberRole(projectId, memberId, role);
    if (!updated) {
      // Not a member, or became the billing owner meanwhile.
      if ((await this.repo.getProjectMember(projectId, memberId)) === undefined) throw new Error('USER_NOT_FOUND');
      throw new Error('BILLING_OWNER_MUST_CHANGE_FIRST');
    }

    const result = await this.repo.getProjectMember(projectId, memberId);
    return {
      userId: result.user_id,
      name: result.name,
      email: result.email,
      role: result.role,
      createdAt: result.created_at,
    };
  }

  async removeMember(userId: string, projectId: string, memberId: string): Promise<void> {
    // Check if user is project owner
    const projects = await this.repo.listProjectsByUserId(userId);
    const project = projects.find((p) => p.id === projectId);
    if (!project || project.role !== 'owner') {
      throw new Error('PROJECT_ACCESS_DENIED');
    }

    // Don't allow removing the last owner
    const members = await this.repo.listProjectMembers(projectId);
    const owners = members.filter((m) => m.role === 'owner');
    if (owners.length === 1 && owners[0].user_id === memberId) {
      throw new Error('CANNOT_REMOVE_LAST_OWNER');
    }
    if (project.owner_user_id === memberId) throw new Error('BILLING_OWNER_MUST_CHANGE_FIRST');

    const removed = await this.repo.removeMember(projectId, memberId);
    if (!removed && members.some((m) => m.user_id === memberId)) throw new Error('BILLING_OWNER_MUST_CHANGE_FIRST');
  }

  /**
   * Moves who pays for a project (KI-7). The current billing owner can hand it to another owner of
   * the project; any owner can take it onto their own plan. Nobody can push a bill onto someone
   * else's account. The project then gets the new payer's plan and limits at once.
   */
  async changeBillingOwner(actorId: string, projectId: string, toUserId: string): Promise<{ project: UserProjectSummary; from: string }> {
    const project = (await this.repo.listProjectsByUserId(actorId)).find((p) => p.id === projectId);
    if (!project || project.role !== 'owner') throw new Error('PROJECT_ACCESS_DENIED');
    const from = project.owner_user_id;
    if (from !== toUserId) {
      if (actorId !== from && actorId !== toUserId) throw new Error('NOT_BILLING_OWNER');
      const target = await this.repo.getProjectMember(projectId, toUserId);
      if (!target || target.role !== 'owner') throw new Error('BILLING_OWNER_MUST_BE_OWNER');
      if (!(await this.repo.changeBillingOwner(projectId, from, toUserId))) throw new Error('BILLING_OWNER_CHANGED');
      // Ingest caches the owner of a project for an hour; drop it so the new plan applies now.
      await getRedis().del(`project_owner:${projectId}`);
    }
    const updated = (await this.repo.listProjectsByUserId(actorId)).find((p) => p.id === projectId);
    if (!updated) throw new Error('PROJECT_NOT_FOUND');
    return { project: this.mapProjectRecord(updated), from };
  }

  /** A new session for a user who has already proven who they are (after the second factor). */
  async issueSession(userId: string): Promise<AuthResult> {
    const user = await this.repo.findById(userId);
    if (!user) throw new Error('INVALID_CREDENTIALS');
    return this.buildAuthResult({ id: user.id, email: user.email, name: user.name });
  }

  private buildAuthResult(user: AuthUser): AuthResult {
    const accessToken = this.generateAccessToken(user.id, user.email);
    return { user, accessToken, token: accessToken };
  }

  private generateAccessToken(userId: string, email: string): string {
    return signAccessToken({ id: userId, email });
  }

  private generateProjectId(): string {
    return `proj_${crypto.randomBytes(12).toString('hex')}`;
  }

  private buildDefaultProjectName(userName: string): string {
    const cleanName = userName.trim();
    if (!cleanName) return 'My First Project';
    return `${cleanName.split(' ')[0]}'s Project`;
  }

  private mapProjectRecord(record: UserProjectRecord): UserProjectSummary {
    return {
      id: record.id,
      name: record.name,
      ownerUserId: record.owner_user_id,
      role: record.role,
      // What ingest enforces (owner's tier and RATE_LIMIT_RPM), not the stored defaults (KI-53).
      plan: normalizeTier(record.owner_plan_tier).toLowerCase(),
      planExpiresAt: record.owner_plan_expires_at ? new Date(record.owner_plan_expires_at).toISOString() : null,
      rateLimitRpm: ingestLimitForTier(record.owner_plan_tier),
      logRetentionDays: record.log_retention_days,
      createdAt: record.created_at,
      updatedAt: record.updated_at,
    };
  }
}
