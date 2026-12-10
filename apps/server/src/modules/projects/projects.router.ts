import { Router } from 'express';
import { requireAuth } from '@shared/middleware/require-auth';
import { ProjectsController } from './projects.controller';
import { SERVER_ENDPOINTS } from '@shared/constants/endpoints';
import { asyncHandler } from '@shared/middleware/async-handler';
import { mountMemberRoutes } from '@modules/users/member.routes';
import { requireProjectAccess } from '@shared/middleware/require-project-access';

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

export { router as projectsRouter };
