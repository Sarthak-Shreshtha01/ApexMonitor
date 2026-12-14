import crypto from 'crypto';
import { config } from '@config';
import { hashPassword } from '@shared/auth/passwords';
import type { Mail } from '@shared/net/mailer';
import { runUnscoped } from '@shared/tenancy/tenant-scope';
import { SessionService } from './session.service';
import { ACCOUNT_TOKEN_TTL_MINUTES, AccountRepository, AccountTokenPurpose } from './account.repository';

/** A link token: 32 random bytes, URL-safe. Only its SHA-256 is stored. */
export function newAccountToken(): { token: string; hash: string } {
  const token = crypto.randomBytes(32).toString('base64url');
  return { token, hash: hashAccountToken(token) };
}

export function hashAccountToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

/** The emails, kept here so their wording is tested along with the flow. */
export function accountMail(
  purpose: AccountTokenPurpose,
  to: string,
  name: string,
  token: string,
  frontendUrl = config.FRONTEND_URL,
): Mail {
  const base = frontendUrl.replace(/\/+$/, '');
  const hi = `Hi ${name.trim() || 'there'},`;
  if (purpose === 'password_reset') {
    return {
      to,
      subject: 'Reset your ApexMonitor password',
      text: [
        hi,
        '',
        'Someone (hopefully you) asked to reset the password for your ApexMonitor account.',
        'Choose a new password here:',
        '',
        `${base}/reset-password?token=${token}`,
        '',
        `The link works once and expires in ${ACCOUNT_TOKEN_TTL_MINUTES.password_reset} minutes. Resetting signs you out everywhere.`,
        "If you didn't ask for this, ignore this email: your password stays the same.",
      ].join('\n'),
    };
  }
  return {
    to,
    subject: 'Confirm your email for ApexMonitor',
    text: [
      hi,
      '',
      'Confirm this address for your ApexMonitor account:',
      '',
      `${base}/verify-email?token=${token}`,
      '',
      'The link works once and expires in 24 hours.',
      "If you didn't create an ApexMonitor account, ignore this email.",
    ].join('\n'),
  };
}

/**
 * Password reset and email verification (P4a). Requests never reveal whether an email has an
 * account: forgot-password answers the same either way and sends nothing when there is none.
 */
export class AccountService {
  constructor(private repo = new AccountRepository()) {}

  /** Queues a reset email if the account exists (and isn't throttled). Always resolves. */
  async requestPasswordReset(email: string): Promise<void> {
    const user = await this.repo.findUserByEmail(email.trim());
    if (!user) return;
    await this.issue(user, 'password_reset');
  }

  /** True when the reset link can still be used (so the page can say so before asking for a password). */
  async isResetTokenValid(token: string): Promise<boolean> {
    return Boolean(await this.repo.peek('password_reset', hashAccountToken(token)));
  }

  async resetPassword(token: string, newPassword: string): Promise<{ userId: string }> {
    const passwordHash = await hashPassword(newPassword);
    const result = await this.repo.resetPassword(hashAccountToken(token), passwordHash);
    if (!result) throw new Error('INVALID_ACCOUNT_TOKEN');
    // A reset signs out every device: refresh is already refused (password_changed_at), and this
    // ends the sessions and stops their access tokens now rather than within 15 minutes.
    await runUnscoped(() => new SessionService().revokeAll(result.userId));
    return result;
  }

  async verifyEmail(token: string): Promise<{ userId: string }> {
    const result = await this.repo.verifyEmail(hashAccountToken(token));
    if (!result) throw new Error('INVALID_ACCOUNT_TOKEN');
    return result;
  }

  /** Sends a verification link to the signed-in user's current address, unless already verified. */
  async sendVerification(userId: string): Promise<{ alreadyVerified: boolean; sent: boolean }> {
    const user = await this.repo.findUserById(userId);
    if (!user) throw new Error('USER_NOT_FOUND');
    if (user.email_verified_at) return { alreadyVerified: true, sent: false };
    return { alreadyVerified: false, sent: await this.issue(user, 'email_verification') };
  }

  private async issue(user: { id: string; email: string; name: string }, purpose: AccountTokenPurpose): Promise<boolean> {
    const { token, hash } = newAccountToken();
    const mail = accountMail(purpose, user.email, user.name, token);
    // A user-level write that belongs to no project: keep it out of the tenant scope (RLS).
    return runUnscoped(() => this.repo.issue({ userId: user.id, email: user.email, purpose, tokenHash: hash, mail }));
  }
}
