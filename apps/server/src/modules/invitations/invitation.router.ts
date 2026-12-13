import { Router } from 'express';
import { SERVER_ENDPOINTS } from '@shared/constants/endpoints';
import { asyncHandler } from '@shared/middleware/async-handler';
import { authRateLimit } from '@shared/middleware/auth-rate-limit';
import { requireAuth } from '@shared/middleware/require-auth';
import { InvitationController } from './invitation.controller';

/** `/invitations`: the invitee's side. The owner's side lives under /projects/:projectId/invitations. */
const router = Router();
const controller = new InvitationController();

router.post(SERVER_ENDPOINTS.invitations.check, authRateLimit('invite-check'), asyncHandler(controller.check));
router.post(SERVER_ENDPOINTS.invitations.accept, requireAuth, authRateLimit('invite-accept'), asyncHandler(controller.accept));

export { router as invitationsRouter };
