import crypto from 'crypto';
import { UserService } from '@modules/users/user.service';
import { CreateKeyInput, CreateRumKeyInput, KeysStatsQuery, ListKeysQuery } from './dto/keys.dto';
import { KeysRepository } from './keys.repository';
import { getRedis } from '@infrastructure/redis';
import { evictRevokedKey } from '@modules/auth/key-cache';
import { apiKeyPrefix, prepareKeyForStorage } from '@modules/auth/key-material';

export class KeysService {
  private usersService = new UserService();
  private repository = new KeysRepository();

  async list(userId: string, query: ListKeysQuery) {
    const projects = await this.usersService.listProjects(userId);

    const allowedProjectIds = query.projectId
      ? projects.filter((project) => project.id === query.projectId).map((project) => project.id)
      : projects.map((project) => project.id);

    if (allowedProjectIds.length === 0) {
      throw new Error('PROJECT_ACCESS_DENIED');
    }

    const keys = await this.repository.listByProjectIds(allowedProjectIds);
    return { keys };
  }

  async stats(userId: string, query: KeysStatsQuery) {
    const projects = await this.usersService.listProjects(userId);

    const allowedProjectIds = query.projectId
      ? projects.filter((project) => project.id === query.projectId).map((project) => project.id)
      : projects.map((project) => project.id);

    if (allowedProjectIds.length === 0) {
      throw new Error('PROJECT_ACCESS_DENIED');
    }

    const stats = await this.repository.getStats(allowedProjectIds, query.timeframe);
    const criticalProjects = projects.filter((project) => allowedProjectIds.includes(project.id) && project.plan !== 'free').length;

    return {
      timeframe: query.timeframe,
      projectScopeCount: allowedProjectIds.length,
      criticalProjects,
      ...stats,
    };
  }

  async create(userId: string, input: CreateKeyInput) {
    await this.assertProjectAccess(userId, input.projectId);

    const random = crypto.randomBytes(24).toString('base64url');
    const plaintextKey = `${apiKeyPrefix()}${random}`;
    const stored = await prepareKeyForStorage(plaintextKey);

    const createdId = await this.repository.insertKey({
      projectId: input.projectId,
      ...stored,
      label: input.label,
    });

    return {
      keyId: createdId,
      keyPrefix: stored.keyPrefix,
      plaintextKey,
      label: input.label,
      projectId: input.projectId,
    };
  }

  /** Browser (RUM) write key. Public by design; `allowedOrigins` limits which sites may use it. */
  async createRum(userId: string, input: CreateRumKeyInput) {
    await this.assertProjectAccess(userId, input.projectId);

    const plaintextKey = `rum_${crypto.randomBytes(32).toString('base64url')}`;
    const stored = await prepareKeyForStorage(plaintextKey);
    const keyId = await this.repository.insertRumKey({
      projectId: input.projectId,
      ...stored,
      label: input.label,
      allowedOrigins: input.allowedOrigins,
    });

    return {
      keyId,
      keyPrefix: stored.keyPrefix,
      key: plaintextKey,
      label: input.label ?? null,
      allowedOrigins: input.allowedOrigins,
      projectId: input.projectId,
    };
  }

  async revoke(userId: string, projectId: string, keyId: number) {
    await this.assertProjectAccess(userId, projectId);
    const revoked = await this.repository.revokeKey(projectId, keyId);

    if (!revoked) {
      throw new Error('KEY_NOT_FOUND');
    }

    // Stop the key working now, not when its cache entry expires.
    await evictRevokedKey(getRedis(), 'api', keyId);
  }

  /** RUM (browser) keys of one project. Never includes the key itself, only its prefix. */
  async listRumKeys(userId: string, projectId: string) {
    await this.assertProjectAccess(userId, projectId);
    return { keys: await this.repository.listRumKeys(projectId) };
  }

  async revokeRumKey(userId: string, projectId: string, keyId: number) {
    await this.assertProjectAccess(userId, projectId);
    const revoked = await this.repository.revokeRumKey(projectId, keyId);

    if (!revoked) {
      throw new Error('KEY_NOT_FOUND');
    }

    await evictRevokedKey(getRedis(), 'rum', keyId);
  }

  private async assertProjectAccess(userId: string, projectId: string): Promise<void> {
    const projects = await this.usersService.listProjects(userId);
    const hasAccess = projects.some((project) => project.id === projectId);

    if (!hasAccess) {
      throw new Error('PROJECT_ACCESS_DENIED');
    }
  }
}
