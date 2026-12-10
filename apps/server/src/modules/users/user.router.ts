import { Router } from 'express';
import { UserController } from './user.controller';
import { AuthController } from '@modules/auth/auth.controller';
import { requireAuth } from '@shared/middleware/require-auth';
import { SERVER_ENDPOINTS } from '@shared/constants/endpoints';
import { asyncHandler } from '@shared/middleware/async-handler';
import { deprecatedAlias } from '@shared/http/deprecation';
import { mountMemberRoutes } from './member.routes';

const router = Router();
const controller = new UserController();
const auth = new AuthController();

// Profile
router.get(SERVER_ENDPOINTS.users.me, requireAuth, asyncHandler(controller.getProfile));
router.patch(SERVER_ENDPOINTS.users.me, requireAuth, asyncHandler(controller.updateProfile));

// Deprecated aliases (ADR-0007): one implementation each, under /auth and /projects.
router.post(
  SERVER_ENDPOINTS.users.register,
  deprecatedAlias(() => '/auth/register'),
  asyncHandler(controller.register),
);
router.post(
  SERVER_ENDPOINTS.users.login,
  deprecatedAlias(() => '/auth/login'),
  asyncHandler(auth.login),
);
router.post(
  SERVER_ENDPOINTS.users.logout,
  deprecatedAlias(() => '/auth/logout'),
  asyncHandler(auth.logout),
);
mountMemberRoutes(router, SERVER_ENDPOINTS.users, [deprecatedAlias((req) => `/projects${req.path}`)]);

export { router as userRouter };
