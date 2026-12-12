import { RequestHandler, Router } from 'express';
import { UserController } from './user.controller';
import { requireAuth } from '@shared/middleware/require-auth';
import { asyncHandler } from '@shared/middleware/async-handler';
import { requireProjectAccess } from '@shared/middleware/require-project-access';
import { requireVerifiedEmail } from '@shared/auth/email-verified';

/**
 * Project member routes. Mounted at `/projects/:projectId/members` (canonical) and, as a
 * deprecated alias, at `/users/:projectId/members` (ADR-0007). `before` runs first on every route.
 */
export function mountMemberRoutes(router: Router, paths: { members: string; member: string }, before: RequestHandler[] = []): void {
  const controller = new UserController();
  const member = requireProjectAccess({ source: 'params', key: 'projectId' });
  const owner = requireProjectAccess({ source: 'params', key: 'projectId', requireOwner: true });

  router.get(paths.members, ...before, requireAuth, member, asyncHandler(controller.listProjectMembers));
  // Adding someone contacts them: only from a confirmed account.
  router.post(paths.members, ...before, requireAuth, owner, requireVerifiedEmail, asyncHandler(controller.addProjectMember));
  router.patch(paths.member, ...before, requireAuth, owner, asyncHandler(controller.updateMemberRole));
  router.delete(paths.member, ...before, requireAuth, owner, asyncHandler(controller.removeMember));
}
