import type { RequestHandler } from 'express';
import { getPg } from '@infrastructure/db/postgres';

/**
 * Accounts that have not confirmed their email can use the dashboard and send telemetry, but
 * nothing that makes ApexMonitor contact other people or take money: inviting teammates, alert
 * email/Slack/webhook channels, payments. Keeps unconfirmed sign-ups from using us to spam.
 * Throws `EMAIL_NOT_VERIFIED` (403) otherwise.
 */
export async function assertEmailVerified(userId: string | undefined): Promise<void> {
  if (!userId) throw new Error('EMAIL_NOT_VERIFIED');
  const { rows } = await getPg().query(`SELECT email_verified_at FROM users WHERE id = $1`, [userId]);
  if (!rows[0]?.email_verified_at) throw new Error('EMAIL_NOT_VERIFIED');
}

/** Route guard form of `assertEmailVerified`, for routes that contact other people or take money. */
export const requireVerifiedEmail: RequestHandler = (req, _res, next) => {
  assertEmailVerified(req.user?.id).then(() => next(), next);
};
