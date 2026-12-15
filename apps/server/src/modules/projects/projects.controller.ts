import { Request, Response, NextFunction } from 'express';
import { ProjectsService } from './projects.service';
import { ActivityQueryDto, BillingOwnerDto, CreateProjectDto, RenameProjectDto } from './dto/project.dto';
import { errorBody, successBody } from '@shared/http/api-contract';
import { auditLogService } from '@shared/services/audit-log.service';

export class ProjectsController {
  private service = new ProjectsService();

  listMine = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = req.user?.id;
      if (!userId) {
        res.status(401).json(errorBody(res, 'UNAUTHORIZED', 'Missing JWT Token'));
        return;
      }

      const projects = await this.service.listUserProjects(userId);
      res.status(200).json(successBody(res, { projects }));
    } catch (error) {
      next(error);
    }
  };

  /** PATCH /projects/:projectId (owner): rename. */
  renameMine = async (req: Request, res: Response): Promise<void> => {
    const userId = req.user!.id;
    const projectId = req.params.projectId as string;
    const data = RenameProjectDto.parse(req.body);
    const { project, previousName } = await this.service.renameUserProject(userId, projectId, data);
    void auditLogService.recordSafe({
      actorUserId: userId,
      projectId,
      action: 'project.renamed',
      resourceType: 'project',
      resourceId: projectId,
      metadata: { from: previousName, to: project.name },
      ipAddress: req.ip,
      userAgent: req.get('user-agent') ?? null,
    });
    res.status(200).json(successBody(res, { project }));
  };

  /** PUT /projects/:projectId/billing-owner (owner): bill the project to another owner, or to yourself. */
  changeBillingOwner = async (req: Request, res: Response): Promise<void> => {
    const userId = req.user!.id;
    const projectId = req.params.projectId as string;
    const { userId: toUserId } = BillingOwnerDto.parse(req.body);
    const { project, from } = await this.service.changeBillingOwner(userId, projectId, toUserId);
    if (from !== toUserId) {
      void auditLogService.recordSafe({
        actorUserId: userId,
        projectId,
        action: 'project.billing_owner_changed',
        resourceType: 'project',
        resourceId: projectId,
        metadata: { from, to: toUserId },
        ipAddress: req.ip,
        userAgent: req.get('user-agent') ?? null,
      });
    }
    res.status(200).json(successBody(res, { project }));
  };

  /** GET /projects/:projectId/activity (owner): who changed what, newest first. */
  activity = async (req: Request, res: Response): Promise<void> => {
    const { before, limit } = ActivityQueryDto.parse(req.query);
    res.status(200).json(successBody(res, await auditLogService.listForProject(req.project!.id, { before, limit })));
  };

  createMine = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = req.user?.id;
      if (!userId) {
        res.status(401).json(errorBody(res, 'UNAUTHORIZED', 'Missing JWT Token'));
        return;
      }

      const data = CreateProjectDto.parse(req.body);
      const project = await this.service.createUserProject(userId, data);
      void auditLogService.recordSafe({
        actorUserId: userId,
        projectId: project.id,
        action: 'project.created',
        resourceType: 'project',
        resourceId: project.id,
        metadata: { name: project.name },
        ipAddress: req.ip,
        userAgent: req.get('user-agent') ?? null,
      });
      res.status(201).json(successBody(res, { project }));
    } catch (error) {
      next(error);
    }
  };
}
