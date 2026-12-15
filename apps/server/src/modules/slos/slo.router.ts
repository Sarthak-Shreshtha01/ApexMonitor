import { Router } from 'express';
import { requireAuth } from '@shared/middleware/require-auth';
import { requireProjectAccess } from '@shared/middleware/require-project-access';
import { asyncHandler } from '@shared/middleware/async-handler';
import { SERVER_ENDPOINTS } from '@shared/constants/endpoints';
import { SloController } from './slo.controller';

const router = Router();
const controller = new SloController();
const E = SERVER_ENDPOINTS.slos;

// Any project member can read and manage objectives: they only read the project's own metrics.
router.get(E.root, requireAuth, requireProjectAccess({ source: 'query' }), asyncHandler(controller.list));
router.post(E.root, requireAuth, requireProjectAccess({ source: 'body' }), asyncHandler(controller.create));
router.patch(E.item, requireAuth, requireProjectAccess({ source: 'query' }), asyncHandler(controller.update));
router.delete(E.item, requireAuth, requireProjectAccess({ source: 'query' }), asyncHandler(controller.remove));

export { router as slosRouter };
