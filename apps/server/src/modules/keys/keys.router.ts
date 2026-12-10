import { Router } from 'express';
import { requireAuth } from '@shared/middleware/require-auth';
import { KeysController } from './keys.controller';
import { SERVER_ENDPOINTS } from '@shared/constants/endpoints';
import { asyncHandler } from '@shared/middleware/async-handler';
import { requireProjectAccess } from '@shared/middleware/require-project-access';

const router = Router();
const controller = new KeysController();

router.get(SERVER_ENDPOINTS.keys.root, requireAuth, asyncHandler(controller.list));
router.get(SERVER_ENDPOINTS.keys.stats, requireAuth, asyncHandler(controller.stats));
router.get(SERVER_ENDPOINTS.keys.rum, requireAuth, requireProjectAccess({ source: 'query' }), asyncHandler(controller.listRum));
router.post(
  SERVER_ENDPOINTS.keys.rum,
  requireAuth,
  requireProjectAccess({ source: 'body', requireOwner: true }),
  asyncHandler(controller.createRum),
);
router.delete(
  SERVER_ENDPOINTS.keys.rumKey,
  requireAuth,
  requireProjectAccess({ source: 'query', requireOwner: true }),
  asyncHandler(controller.revokeRum),
);
router.post(
  SERVER_ENDPOINTS.keys.root,
  requireAuth,
  requireProjectAccess({ source: 'body', requireOwner: true }),
  asyncHandler(controller.create),
);
router.delete(
  SERVER_ENDPOINTS.keys.key,
  requireAuth,
  requireProjectAccess({ source: 'query', requireOwner: true }),
  asyncHandler(controller.revoke),
);

export { router as keysRouter };
