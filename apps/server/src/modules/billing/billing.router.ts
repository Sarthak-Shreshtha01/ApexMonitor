import { requireVerifiedEmail } from '@shared/auth/email-verified';
import { Router } from 'express';
import { AutopayController, BillingController } from './billing.controller';
import { requireAuth } from '@shared/middleware/require-auth';
import { SERVER_ENDPOINTS } from '@shared/constants/endpoints';
import { asyncHandler } from '@shared/middleware/async-handler';

const router = Router();
const controller = new BillingController();
const autopay = new AutopayController();
const E = SERVER_ENDPOINTS.billing;

// Human-initiated (Protected by JWT)
router.post(SERVER_ENDPOINTS.billing.checkout, requireAuth, requireVerifiedEmail, asyncHandler(controller.checkout));

router.get(E.summary, requireAuth, asyncHandler(autopay.summary));
router.put(E.profile, requireAuth, asyncHandler(autopay.saveProfile));
router.post(E.autopay, requireAuth, requireVerifiedEmail, asyncHandler(autopay.start));
router.post(E.autopayCancel, requireAuth, asyncHandler(autopay.cancel));
router.get(E.invoice, requireAuth, asyncHandler(autopay.invoice));
router.post(E.webhookAutopay, asyncHandler(autopay.webhook));

// Machine-initiated (Public, Protected by Cryptography)
router.post(SERVER_ENDPOINTS.billing.webhookPhonePe, asyncHandler(controller.webhook));

export { router as billingRouter };
