import type { Request, Response } from 'express';
import { successBody } from '@shared/http/api-contract';
import { auditLogService } from '@shared/services/audit-log.service';
import { CreateInvitationDto, InvitationParamDto, InvitationTokenDto } from './dto/invitation.dto';
import { InvitationService } from './invitation.service';

export class InvitationController {
  constructor(private service = new InvitationService()) {}

  /** Owner: invite an address (an email goes out through the outbox). */
  create = async (req: Request, res: Response): Promise<void> => {
    const projectId = req.project!.id;
    const { email, role } = CreateInvitationDto.parse(req.body);
    const invitation = await this.service.invite(projectId, req.user!.id, email, role);
    this.audit(req, projectId, 'project.member_invited', String(invitation.id), { email, role });
    res.status(201).json(successBody(res, { invitation }));
  };

  list = async (req: Request, res: Response): Promise<void> => {
    res.status(200).json(successBody(res, { invitations: await this.service.list(req.project!.id) }));
  };

  revoke = async (req: Request, res: Response): Promise<void> => {
    const { projectId, invitationId } = InvitationParamDto.parse(req.params);
    await this.service.revoke(projectId, invitationId);
    this.audit(req, projectId, 'project.invitation_revoked', String(invitationId));
    res.status(204).send();
  };

  /** Public (rate limited): what the invitation is for, so the page can show it before sign-in. */
  check = async (req: Request, res: Response): Promise<void> => {
    const { token } = InvitationTokenDto.parse(req.body);
    res.status(200).json(successBody(res, { invitation: await this.service.peek(token) }));
  };

  /** Signed in with the invited address: join the project. */
  accept = async (req: Request, res: Response): Promise<void> => {
    const { token } = InvitationTokenDto.parse(req.body);
    const joined = await this.service.accept(token, req.user!.id);
    this.audit(req, joined.projectId, 'project.member_joined', req.user!.id, { role: joined.role });
    res.status(200).json(successBody(res, joined));
  };

  private audit(req: Request, projectId: string, action: string, resourceId: string, metadata?: Record<string, unknown>): void {
    void auditLogService.recordSafe({
      actorUserId: req.user!.id,
      projectId,
      action,
      resourceType: 'project_invitation',
      resourceId,
      metadata,
      ipAddress: req.ip,
      userAgent: req.get('user-agent') ?? null,
    });
  }
}
