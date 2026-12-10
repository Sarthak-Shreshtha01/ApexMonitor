import { Request, Response, NextFunction } from 'express';
import { UserService } from './user.service';
import { AddMemberDto, RegisterDto, LoginDto, UpdateMemberRoleDto, UpdateProfileDto } from './dto/user.dto';
import { auditLogService } from '@shared/services/audit-log.service';
import { clearSessionCookies, sessionBody, setSessionCookies } from '@shared/auth/session-cookie';
import { errorBody, successBody } from '@shared/http/api-contract';

/**
 * Domain errors of this module. They keep their specific code (clients match on it) and get the
 * standard error envelope with a readable message and the request id (KI-52).
 */
const USER_ERRORS: Record<string, { status: number; message: string }> = {
  EMAIL_IN_USE: { status: 409, message: 'An account with this email already exists.' },
  INVALID_CREDENTIALS: { status: 401, message: 'Invalid email or password.' },
  USER_NOT_FOUND: { status: 404, message: 'No user with that email or id exists.' },
  PROJECT_ACCESS_DENIED: { status: 403, message: 'You do not have access to this project.' },
  CANNOT_DEMOTE_LAST_OWNER: { status: 400, message: 'A project needs at least one owner. Make someone else an owner first.' },
  CANNOT_REMOVE_LAST_OWNER: { status: 400, message: 'A project needs at least one owner. Add another owner first.' },
};

/** Sends a known domain error; returns false for anything else (left to the error handler). */
function sendUserError(res: Response, error: unknown): boolean {
  const known = error instanceof Error ? USER_ERRORS[error.message] : undefined;
  if (!known) return false;
  res.status(known.status).json(errorBody(res, (error as Error).message, known.message));
  return true;
}



export class UserController {
  private service = new UserService();

  public register = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = RegisterDto.parse(req.body);
      const result = await this.service.register(data);
      setSessionCookies(res, result.accessToken, result.refreshToken);
      void auditLogService.recordSafe({
        actorUserId: result.user.id,
        action: 'user.registered',
        resourceType: 'user',
        resourceId: result.user.id,
        metadata: { email: result.user.email },
        ipAddress: req.ip,
        userAgent: req.get('user-agent') ?? null,
      });
      res.status(201).json(successBody(res, sessionBody(result)));
    } catch (error: unknown) {
      if (sendUserError(res, error)) return;
      next(error);
    }
  };

  public login = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = LoginDto.parse(req.body);
      const result = await this.service.login(data);
      setSessionCookies(res, result.accessToken, result.refreshToken);
      void auditLogService.recordSafe({
        actorUserId: result.user.id,
        action: 'user.logged_in',
        resourceType: 'user_session',
        resourceId: result.user.id,
        metadata: { email: result.user.email },
        ipAddress: req.ip,
        userAgent: req.get('user-agent') ?? null,
      });
      res.status(200).json(successBody(res, sessionBody(result)));
    } catch (error: unknown) {
      if (sendUserError(res, error)) return;
      next(error);
    }
  };

  public logout = async (req: Request, res: Response): Promise<void> => {
    void auditLogService.recordSafe({
      actorUserId: req.user?.id ?? null,
      action: 'auth.logout',
      resourceType: 'user_session',
      resourceId: req.user?.id ?? null,
      ipAddress: req.ip,
      userAgent: req.get('user-agent') ?? null,
    });
    clearSessionCookies(res);
    res.status(204).send();
  };

  public getProfile = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = req.user?.id;
      if (!userId) {
        res.status(401).json(errorBody(res, 'UNAUTHORIZED', 'Missing or invalid access token'));
        return;
      }

      const profile = await this.service.getProfile(userId);
      res.status(200).json(successBody(res, { profile }));
    } catch (error: unknown) {
      if (sendUserError(res, error)) return;
      next(error);
    }
  };

  public updateProfile = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = req.user?.id;
      if (!userId) {
        res.status(401).json(errorBody(res, 'UNAUTHORIZED', 'Missing or invalid access token'));
        return;
      }

      const payload = UpdateProfileDto.parse(req.body);
      const profile = await this.service.updateProfile(
        userId,
        payload.name,
        payload.email,
        payload.company,
        payload.jobTitle,
        payload.timezone,
      );
      void auditLogService.recordSafe({
        actorUserId: userId,
        action: 'user.profile_updated',
        resourceType: 'user',
        resourceId: userId,
        metadata: { email: profile.email },
        ipAddress: req.ip,
        userAgent: req.get('user-agent') ?? null,
      });
      res.status(200).json(successBody(res, { profile }));
    } catch (error: unknown) {
      if (sendUserError(res, error)) return;
      next(error);
    }
  };

  public listProjectMembers = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = req.user?.id;
      if (!userId) {
        res.status(401).json(errorBody(res, 'UNAUTHORIZED', 'Missing or invalid access token'));
        return;
      }

      const projectId = req.params.projectId as string;
      const members = await this.service.listProjectMembers(userId, projectId);
      void auditLogService.recordSafe({
        actorUserId: userId,
        projectId,
        action: 'project.members_listed',
        resourceType: 'project',
        resourceId: projectId,
        ipAddress: req.ip,
        userAgent: req.get('user-agent') ?? null,
      });
      res.status(200).json(successBody(res, { members }));
    } catch (error: unknown) {
      if (sendUserError(res, error)) return;
      next(error);
    }
  };

  public addProjectMember = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = req.user?.id;
      if (!userId) {
        res.status(401).json(errorBody(res, 'UNAUTHORIZED', 'Missing or invalid access token'));
        return;
      }

      const projectId = req.params.projectId as string;
      const { email, role } = AddMemberDto.parse(req.body); // invalid → 400 via the error handler

      const member = await this.service.addProjectMember(userId, projectId, email, role);
      void auditLogService.recordSafe({
        actorUserId: userId,
        projectId,
        action: 'project.member_added',
        resourceType: 'project_member',
        resourceId: member.userId,
        metadata: { email, role },
        ipAddress: req.ip,
        userAgent: req.get('user-agent') ?? null,
      });
      res.status(201).json(successBody(res, { member }));
    } catch (error: unknown) {
      if (sendUserError(res, error)) return;
      next(error);
    }
  };

  public updateMemberRole = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = req.user?.id;
      if (!userId) {
        res.status(401).json(errorBody(res, 'UNAUTHORIZED', 'Missing or invalid access token'));
        return;
      }

      const projectId = req.params.projectId as string;
      const memberId = req.params.memberId as string;
      const { role } = UpdateMemberRoleDto.parse(req.body);

      const member = await this.service.updateMemberRole(userId, projectId, memberId, role);
      void auditLogService.recordSafe({
        actorUserId: userId,
        projectId,
        action: 'project.member_role_updated',
        resourceType: 'project_member',
        resourceId: memberId,
        metadata: { role },
        ipAddress: req.ip,
        userAgent: req.get('user-agent') ?? null,
      });
      res.status(200).json(successBody(res, { member }));
    } catch (error: unknown) {
      if (sendUserError(res, error)) return;
      next(error);
    }
  };

  public removeMember = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = req.user?.id;
      if (!userId) {
        res.status(401).json(errorBody(res, 'UNAUTHORIZED', 'Missing or invalid access token'));
        return;
      }

      const projectId = req.params.projectId as string;
      const memberId = req.params.memberId as string;

      await this.service.removeMember(userId, projectId, memberId);
      void auditLogService.recordSafe({
        actorUserId: userId,
        projectId,
        action: 'project.member_removed',
        resourceType: 'project_member',
        resourceId: memberId,
        ipAddress: req.ip,
        userAgent: req.get('user-agent') ?? null,
      });
      res.status(204).send();
    } catch (error: unknown) {
      if (sendUserError(res, error)) return;
      next(error);
    }
  };
}