import { Router } from 'express';
import { requireAuth } from '@shared/middleware/require-auth';
import { ProjectsController } from './projects.controller';
import { SERVER_ENDPOINTS } from '@shared/constants/endpoints';
import { asyncHandler } from '@shared/middleware/async-handler';
import { mountMemberRoutes } from '@modules/users/member.routes';
import { requireProjectAccess } from '@shared/middleware/require-project-access';
import { requireVerifiedEmail } from '@shared/auth/email-verified';
import { InvitationController } from '@modules/invitations/invitation.controller';

const router = Router();
const controller = new ProjectsController();

router.get(SERVER_ENDPOINTS.projects.root, requireAuth, asyncHandler(controller.listMine));
router.post(SERVER_ENDPOINTS.projects.root, requireAuth, asyncHandler(controller.createMine));
router.patch(
  SERVER_ENDPOINTS.projects.project,
  requireAuth,
  requireProjectAccess({ source: 'params', key: 'projectId', requireOwner: true }),
  asyncHandler(controller.renameMine),
);
mountMemberRoutes(router, SERVER_ENDPOINTS.projects);

// Invitations by email (owners; inviting contacts someone, so only from a confirmed account).
const invitations = new InvitationController();
const owner = requireProjectAccess({ source: 'params', key: 'projectId', requireOwner: true });
router.get(SERVER_ENDPOINTS.projects.invitations, requireAuth, owner, asyncHandler(invitations.list));
router.post(SERVER_ENDPOINTS.projects.invitations, requireAuth, owner, requireVerifiedEmail, asyncHandler(invitations.create));
router.delete(SERVER_ENDPOINTS.projects.invitation, requireAuth, owner, asyncHandler(invitations.revoke));

// Who pays for the project: owners only; the service decides who may move it where.
router.put(SERVER_ENDPOINTS.projects.billingOwner, requireAuth, owner, asyncHandler(controller.changeBillingOwner));
router.get(SERVER_ENDPOINTS.projects.activity, requireAuth, owner, asyncHandler(controller.activity));

export { router as projectsRouter };
