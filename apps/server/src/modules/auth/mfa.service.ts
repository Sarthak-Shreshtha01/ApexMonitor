import crypto from 'crypto';
import { getRedis } from '@infrastructure/redis';
import { matchTotp, newTotpSecret, otpauthUri } from '@shared/auth/totp';
import { openSecret, sealSecret } from '@shared/auth/secret-box';
import type { Mail } from '@shared/net/mailer';
import { runUnscoped } from '@shared/tenancy/tenant-scope';
import { MfaRepository } from './mfa.repository';

const SECRET_PURPOSE = 'totp';
export const MFA_SETUP_TTL_SECONDS = 15 * 60;
export const MFA_CHALLENGE_TTL_SECONDS = 5 * 60;
/** Wrong codes allowed for one sign-in before the password has to be entered again. */
export const MFA_CHALLENGE_ATTEMPTS = 5;
export const RECOVERY_CODE_COUNT = 10;

const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
const setupKey = (userId: string) => `mfa:setup:${userId}`;
const challengeKey = (token: string) => `mfa:challenge:${sha256(token)}`;

/** `xxxxx-xxxxx`, lowercase base32-ish without look-alikes; compared case- and dash-insensitively. */
export function newRecoveryCodes(n = RECOVERY_CODE_COUNT): string[] {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  return Array.from({ length: n }, () => {
    const chars = Array.from(crypto.randomBytes(10), (b) => alphabet[b % alphabet.length]).join('');
    return `${chars.slice(0, 5)}-${chars.slice(5)}`;
  });
}

export function hashRecoveryCode(code: string): string {
  return sha256(code.trim().toLowerCase().replace(/[\s-]/g, ''));
}

function notice(to: string, name: string, on: boolean): Mail {
  const hi = `Hi ${name.trim() || 'there'},`;
  return on
    ? {
        to,
        subject: 'Two-factor sign-in is on for your ApexMonitor account',
        text: [
          hi,
          '',
          'Two-factor sign-in was just turned on for your ApexMonitor account. Signing in now needs a code from your authenticator app (or a recovery code).',
          '',
          "If you didn't do this, reset your password and contact your administrator.",
        ].join('\n'),
      }
    : {
        to,
        subject: 'Two-factor sign-in was turned off for your ApexMonitor account',
        text: [
          hi,
          '',
          'Two-factor sign-in was just turned off for your ApexMonitor account. Signing in now needs only your password.',
          '',
          "If you didn't do this, reset your password and turn two-factor sign-in back on.",
        ].join('\n'),
      };
}

export interface MfaChallenge {
  mfaRequired: true;
  mfaToken: string;
}

/**
 * Two-factor sign-in (P4a): TOTP from an authenticator app, with single-use recovery codes.
 * Users are not tenant data, so everything runs outside the tenant scope.
 */
export class MfaService {
  constructor(private repo = new MfaRepository()) {}

  async status(userId: string): Promise<{ enabled: boolean; recoveryCodesLeft: number }> {
    return runUnscoped(async () => {
      const enabled = await this.repo.isEnabled(userId);
      return { enabled, recoveryCodesLeft: enabled ? await this.repo.remainingRecoveryCodes(userId) : 0 };
    });
  }

  isEnabled(userId: string): Promise<boolean> {
    return runUnscoped(() => this.repo.isEnabled(userId));
  }

  /** A new secret to scan; it only takes effect once `enable` gets a code from it. */
  async beginSetup(userId: string): Promise<{ secret: string; otpauthUri: string }> {
    const user = await runUnscoped(() => this.repo.findUser(userId));
    if (!user) throw new Error('USER_NOT_FOUND');
    if (user.totp_enabled_at) throw new Error('MFA_ALREADY_ENABLED');
    const secret = newTotpSecret();
    await getRedis().set(setupKey(userId), sealSecret(secret, SECRET_PURPOSE), 'EX', MFA_SETUP_TTL_SECONDS);
    return { secret, otpauthUri: otpauthUri(secret, user.email) };
  }

  /** Confirms the app works (a current code), turns 2FA on and returns the recovery codes, shown once. */
  async enable(userId: string, code: string): Promise<{ recoveryCodes: string[] }> {
    return runUnscoped(async () => {
      const user = await this.repo.findUser(userId);
      if (!user) throw new Error('USER_NOT_FOUND');
      if (user.totp_enabled_at) throw new Error('MFA_ALREADY_ENABLED');
      const pending = await getRedis().get(setupKey(userId));
      if (!pending) throw new Error('MFA_SETUP_EXPIRED');
      const step = matchTotp(openSecret(pending, SECRET_PURPOSE), code);
      if (step === null) throw new Error('INVALID_MFA_CODE');
      const recoveryCodes = newRecoveryCodes();
      await this.repo.enable(userId, pending, step, recoveryCodes.map(hashRecoveryCode), notice(user.email, user.name, true));
      await getRedis().del(setupKey(userId));
      return { recoveryCodes };
    });
  }

  async disable(userId: string, code: string): Promise<void> {
    await runUnscoped(async () => {
      const user = await this.repo.findUser(userId);
      if (!user?.totp_enabled_at) throw new Error('MFA_NOT_ENABLED');
      if (!(await this.checkCode(user.id, user.totp_secret_enc, code))) throw new Error('INVALID_MFA_CODE');
      await this.repo.disable(userId, notice(user.email, user.name, false));
    });
  }

  async regenerateRecoveryCodes(userId: string, code: string): Promise<{ recoveryCodes: string[] }> {
    return runUnscoped(async () => {
      const user = await this.repo.findUser(userId);
      if (!user?.totp_enabled_at) throw new Error('MFA_NOT_ENABLED');
      if (!(await this.checkCode(user.id, user.totp_secret_enc, code))) throw new Error('INVALID_MFA_CODE');
      const recoveryCodes = newRecoveryCodes();
      await this.repo.replaceRecoveryCodes(userId, recoveryCodes.map(hashRecoveryCode));
      return { recoveryCodes };
    });
  }

  /** After a correct password (or OAuth sign-in): a short-lived token to send with the code. */
  async challenge(userId: string): Promise<MfaChallenge> {
    const mfaToken = crypto.randomBytes(32).toString('base64url');
    await getRedis().set(challengeKey(mfaToken), JSON.stringify({ userId, attempts: 0 }), 'EX', MFA_CHALLENGE_TTL_SECONDS);
    return { mfaRequired: true, mfaToken };
  }

  /**
   * Returns the user id when the code is right. A wrong code counts against the challenge; after
   * MFA_CHALLENGE_ATTEMPTS the challenge is gone and sign-in starts over (INVALID_MFA_TOKEN).
   */
  async completeChallenge(mfaToken: string, code: string): Promise<string> {
    const redis = getRedis();
    const key = challengeKey(mfaToken);
    const raw = await redis.get(key);
    if (!raw) throw new Error('INVALID_MFA_TOKEN');
    const { userId, attempts } = JSON.parse(raw) as { userId: string; attempts: number };
    const ok = await runUnscoped(async () => {
      const user = await this.repo.findUser(userId);
      return Boolean(user?.totp_enabled_at) && this.checkCode(userId, user!.totp_secret_enc, code);
    });
    if (ok) {
      // Only one request can complete a challenge.
      if ((await redis.del(key)) === 0) throw new Error('INVALID_MFA_TOKEN');
      return userId;
    }
    if (attempts + 1 >= MFA_CHALLENGE_ATTEMPTS) await redis.del(key);
    else await redis.set(key, JSON.stringify({ userId, attempts: attempts + 1 }), 'KEEPTTL');
    throw new Error('INVALID_MFA_CODE');
  }

  /** A current authenticator code not used before, or an unused recovery code. */
  private async checkCode(userId: string, sealed: string | null, code: string): Promise<boolean> {
    const given = code.trim();
    if (/^\d{3}\s?\d{3}$/.test(given)) {
      if (!sealed) return false;
      const step = matchTotp(openSecret(sealed, SECRET_PURPOSE), given.replace(/\s/g, ''));
      return step !== null && (await this.repo.claimStep(userId, step));
    }
    return this.repo.useRecoveryCode(userId, hashRecoveryCode(given));
  }
}
