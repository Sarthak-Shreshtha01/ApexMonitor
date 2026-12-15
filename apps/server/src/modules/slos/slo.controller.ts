import type { Request, Response } from 'express';
import { getRedis } from '@infrastructure/redis';
import { successBody } from '@shared/http/api-contract';
import { auditLogService } from '@shared/services/audit-log.service';
import { CreateSloDto, SloIdParamDto, UpdateSloDto } from './dto/slo.dto';
import { SloRepository, type Slo } from './slo.repository';

const MAX_PER_PROJECT = 50;
const STATUS_CACHE_SECONDS = 30;

/** /slos: objectives with their live status. The project always comes from the access check. */
export class SloController {
  constructor(private readonly repo = new SloRepository()) {}

  list = async (req: Request, res: Response): Promise<void> => {
    const projectId = req.project!.id;
    const redis = getRedis();
    const key = `metrics:${projectId}:slos`;
    const hit = await redis.get(key);
    if (hit) {
      res.status(200).json(successBody(res, JSON.parse(hit)));
      return;
    }
    const slos = await this.repo.list(projectId);
    const withStatus = await Promise.all(slos.map(async (slo) => ({ ...slo, status: await this.repo.status(slo) })));
    const data = { slos: withStatus };
    await redis.setex(key, STATUS_CACHE_SECONDS, JSON.stringify(data));
    res.status(200).json(successBody(res, data));
  };

  create = async (req: Request, res: Response): Promise<void> => {
    const input = CreateSloDto.parse({ ...req.body, projectId: req.project!.id });
    if ((await this.repo.count(input.projectId)) >= MAX_PER_PROJECT) throw new Error('SLO_LIMIT_REACHED');
    const slo = await this.repo.create(input, req.user!.id);
    await this.forget(slo.projectId);
    this.audit(req, 'slo.created', slo);
    res.status(201).json(successBody(res, { slo: { ...slo, status: await this.repo.status(slo) } }));
  };

  update = async (req: Request, res: Response): Promise<void> => {
    const { sloId } = SloIdParamDto.parse(req.params);
    const patch = UpdateSloDto.parse(req.body);
    const existing = await this.repo.get(req.project!.id, sloId);
    if (!existing) throw new Error('SLO_NOT_FOUND');
    if (patch.thresholdMs !== undefined && existing.kind !== 'latency') throw new Error('SLO_THRESHOLD_LATENCY_ONLY');
    const slo = await this.repo.update(req.project!.id, sloId, patch);
    if (!slo) throw new Error('SLO_NOT_FOUND');
    await this.forget(slo.projectId);
    this.audit(req, 'slo.updated', slo, { fields: Object.keys(patch) });
    res.status(200).json(successBody(res, { slo: { ...slo, status: await this.repo.status(slo) } }));
  };

  remove = async (req: Request, res: Response): Promise<void> => {
    const { sloId } = SloIdParamDto.parse(req.params);
    const slo = await this.repo.remove(req.project!.id, sloId);
    if (!slo) throw new Error('SLO_NOT_FOUND');
    await this.forget(slo.projectId);
    this.audit(req, 'slo.deleted', slo);
    res.status(200).json(successBody(res, { deleted: true }));
  };

  private async forget(projectId: string): Promise<void> {
    await getRedis()
      .del(`metrics:${projectId}:slos`)
      .catch(() => undefined);
  }

  private audit(req: Request, action: string, slo: Slo, extra: Record<string, unknown> = {}): void {
    void auditLogService.recordSafe({
      actorUserId: req.user?.id ?? null,
      projectId: slo.projectId,
      action,
      resourceType: 'slo',
      resourceId: String(slo.id),
      metadata: { name: slo.name, kind: slo.kind, target: slo.target, ...extra },
      ipAddress: req.ip,
      userAgent: req.get('user-agent') ?? null,
    });
  }
}
