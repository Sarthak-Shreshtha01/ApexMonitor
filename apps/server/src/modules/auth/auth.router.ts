import { Router } from 'express';
import { AuthController } from './auth.controller';
import { MfaController } from './mfa.controller';
import { AccountController } from './account.controller';
import { authRateLimit } from '@shared/middleware/auth-rate-limit';
import { UserController } from '@modules/users/user.controller';
import { KeysController } from '@modules/keys/keys.controller';
import { deprecatedAlias } from '@shared/http/deprecation';
import { SERVER_ENDPOINTS } from '@shared/constants/endpoints';
import { requireAuth } from '@shared/middleware/require-auth';
import { asyncHandler } from '@shared/middleware/async-handler';
import { requireProjectAccess } from '@shared/middleware/require-project-access';

const router = Router();
const controller = new AuthController();
const users = new UserController();
const keys = new KeysController();
const account = new AccountController();

router.post(SERVER_ENDPOINTS.auth.register, authRateLimit('register'), asyncHandler(users.register));

router.post(SERVER_ENDPOINTS.auth.login, authRateLimit('login'), asyncHandler(controller.login));
router.post(SERVER_ENDPOINTS.auth.refresh, asyncHandler(controller.refresh));
router.post(SERVER_ENDPOINTS.auth.logout, asyncHandler(controller.logout));
router.get(SERVER_ENDPOINTS.auth.oauthProviders, asyncHandler(controller.oauthProviders));
router.get(SERVER_ENDPOINTS.auth.oauthStart, asyncHandler(controller.oauthStart));
router.get(SERVER_ENDPOINTS.auth.oauthCallback, asyncHandler(controller.oauthCallback));
router.post(SERVER_ENDPOINTS.auth.oauthExchange, asyncHandler(controller.oauthExchange));

// Account recovery and email verification.
router.post(SERVER_ENDPOINTS.auth.forgotPassword, authRateLimit('forgot'), asyncHandler(account.forgotPassword));
router.post(SERVER_ENDPOINTS.auth.resetPasswordCheck, authRateLimit('reset'), asyncHandler(account.checkResetToken));
router.post(SERVER_ENDPOINTS.auth.resetPassword, authRateLimit('reset'), asyncHandler(account.resetPassword));
router.post(SERVER_ENDPOINTS.auth.verifyEmail, authRateLimit('verify'), asyncHandler(account.verifyEmail));
router.post(SERVER_ENDPOINTS.auth.sendVerification, requireAuth, asyncHandler(account.sendVerification));

// Two-factor sign-in (P4a).
const mfa = new MfaController();
router.post(SERVER_ENDPOINTS.auth.loginMfa, authRateLimit('mfa'), asyncHandler(controller.loginMfa));
router.get(SERVER_ENDPOINTS.auth.mfa, requireAuth, asyncHandler(mfa.status));
router.post(SERVER_ENDPOINTS.auth.mfaSetup, requireAuth, asyncHandler(mfa.setup));
router.post(SERVER_ENDPOINTS.auth.mfaEnable, requireAuth, authRateLimit('mfa'), asyncHandler(mfa.enable));
router.post(SERVER_ENDPOINTS.auth.mfaDisable, requireAuth, authRateLimit('mfa'), asyncHandler(mfa.disable));
router.post(SERVER_ENDPOINTS.auth.mfaRecoveryCodes, requireAuth, authRateLimit('mfa'), asyncHandler(mfa.recoveryCodes));

// Signed-in sessions (P4a). revoke-others is registered before :sessionId, which would match it.
router.get(SERVER_ENDPOINTS.auth.sessions, requireAuth, asyncHandler(controller.listSessions));
router.post(SERVER_ENDPOINTS.auth.sessionsRevokeOthers, requireAuth, asyncHandler(controller.revokeOtherSessions));
router.delete(SERVER_ENDPOINTS.auth.session, requireAuth, asyncHandler(controller.revokeSession));

// Deprecated aliases (ADR-0007), served by the keys module.
const owner = requireProjectAccess({ source: 'body', requireOwner: true });
router.post(
  SERVER_ENDPOINTS.auth.keys,
  deprecatedAlias(() => '/keys'),
  requireAuth,
  owner,
  asyncHandler(keys.createLegacy),
);
router.post(
  SERVER_ENDPOINTS.auth.rumKeys,
  deprecatedAlias(() => '/keys/rum'),
  requireAuth,
  owner,
  asyncHandler(keys.createRum),
);

export { router as authRouter };
