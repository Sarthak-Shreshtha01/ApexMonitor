import { Router } from 'express';
import { MetricsController } from './metrics.controller';
import { ExplorerController } from './explorer.controller';
import { requireAuth } from '@shared/middleware/require-auth';
import { SERVER_ENDPOINTS } from '@shared/constants/endpoints';
import { asyncHandler } from '@shared/middleware/async-handler';
import { requireProjectAccess } from '@shared/middleware/require-project-access';

const router = Router();
const controller = new MetricsController();

// GET /api/v1/metrics/overview
router.get(SERVER_ENDPOINTS.metrics.overview, requireAuth, requireProjectAccess({ source: 'query' }), asyncHandler(controller.getOverview));

// GET /api/v1/metrics/latency
router.get(SERVER_ENDPOINTS.metrics.latency, requireAuth, requireProjectAccess({ source: 'query' }), asyncHandler(controller.getLatency));

// GET /api/v1/metrics/operations
router.get(
  SERVER_ENDPOINTS.metrics.operations,
  requireAuth,
  requireProjectAccess({ source: 'query' }),
  asyncHandler(controller.getOperations),
);

// Endpoint page and error groups (members of the project).
const explorer = new ExplorerController();
const member = requireProjectAccess({ source: 'query' });
router.get(SERVER_ENDPOINTS.metrics.endpoint, requireAuth, member, asyncHandler(explorer.endpoint));
router.get(SERVER_ENDPOINTS.metrics.errors, requireAuth, member, asyncHandler(explorer.errors));
router.get(SERVER_ENDPOINTS.metrics.endpoints, requireAuth, member, asyncHandler(explorer.endpoints));
router.get(SERVER_ENDPOINTS.metrics.heatmap, requireAuth, member, asyncHandler(explorer.heatmap));

export { router as metricsRouter };
