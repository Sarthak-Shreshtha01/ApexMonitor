import { Router } from 'express';
import { requireAuth } from '@shared/middleware/require-auth';
import { requireProjectAccess } from '@shared/middleware/require-project-access';
import { asyncHandler } from '@shared/middleware/async-handler';
import { SERVER_ENDPOINTS } from '@shared/constants/endpoints';
import { AnalysisController } from './analysis.controller';

const router = Router();
const controller = new AnalysisController();
const E = SERVER_ENDPOINTS.analysis;

router.get(E.root, requireAuth, requireProjectAccess({ source: 'query' }), asyncHandler(controller.get));
router.post(E.ai, requireAuth, requireProjectAccess({ source: 'body' }), asyncHandler(controller.ai));

export { router as analysisRouter };
