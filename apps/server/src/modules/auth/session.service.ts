import crypto from 'crypto';
import { getRedis } from '@infrastructure/redis';
import { signAccessToken, signRefreshToken, verifyRefreshToken } from '@shared/auth/tokens';
import { REFRESH_COOKIE_MAX_AGE_SECONDS } from '@shared/auth/session-cookie';
import { UserRepository } from '@modules/users/user.repository';
import { SessionRepository, SessionRow } from './session.repository';

/** Access tokens live 15 minutes; a revoked session's marker must outlive any of them. */
export const REVOKED_MARKER_SECONDS = 15 * 60 + 60;
const revokedKey = (sessionId: string) => `session:revoked:${sessionId}`;

export interface SessionTokens {
  sessionId: string;
  accessToken: string;
  refreshToken: string;
}

export interface SessionView {
  id: string;
  device: string;
  createdAt: string;
  lastUsedAt: string;
  current: boolean;
}

const expiry = () => new Date(Date.now() + REFRESH_COOKIE_MAX_AGE_SECONDS * 1000);

/** "Chrome on macOS" from a user agent; good enough to recognise your own devices. */
export function describeDevice(userAgent: string | null | undefined): string {
  const ua = userAgent ?? '';
  if (!ua) return 'Unknown device';
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /OPR\/|Opera/.test(ua)
      ? 'Opera'
      : /Firefox\//.test(ua)
        ? 'Firefox'
        : /Chrome\//.test(ua)
          ? 'Chrome'
          : /Safari\//.test(ua)
            ? 'Safari'
            : /curl|node|python|axios|okhttp|Go-http/i.test(ua)
              ? 'API client'
              : 'Browser';
  const os = /iPhone|iPad|iPod/.test(ua)
    ? 'iOS'
    : /Android/.test(ua)
      ? 'Android'
      : /Mac OS X|Macintosh/.test(ua)
        ? 'macOS'
        : /Windows/.test(ua)
          ? 'Windows'
          : /Linux|X11/.test(ua)
            ? 'Linux'
            : '';
  return os ? `${browser} on ${os}` : browser;
}

/**
 * Signed-in sessions. A session starts when a sign-in fully succeeds (after the second factor),
 * and only then is a refresh token minted, carrying the session id. Refreshing needs the session
 * to be live, so ending one (sign out, "sign out everywhere", a password reset) stops its refresh
 * token at once and its access tokens on their next request (see isRevoked).
 */
export class SessionService {
  constructor(
    private readonly sessions = new SessionRepository(),
    private readonly users = new UserRepository(),
  ) {}

  async open(user: { id: string; email: string }, userAgent: string | null | undefined): Promise<SessionTokens> {
    const sessionId = `ses_${crypto.randomBytes(16).toString('hex')}`;
    await this.sessions.create({ id: sessionId, userId: user.id, userAgent: userAgent?.slice(0, 512) ?? null, expiresAt: expiry() });
    return this.tokensFor({ ...user, sessionId });
  }

  /** A new token pair for a live session (the expiry slides 30 days); throws INVALID_REFRESH_TOKEN otherwise. */
  async refresh(rawRefreshToken: string): Promise<SessionTokens & { user: { id: string; email: string } }> {
    let claims;
    try {
      claims = verifyRefreshToken(rawRefreshToken);
    } catch {
      throw new Error('INVALID_REFRESH_TOKEN');
    }
    // Tokens from before sessions existed carry no session id: sign in again.
    if (!claims.sessionId) throw new Error('INVALID_REFRESH_TOKEN');
    const session = await this.sessions.findLive(claims.sessionId);
    if (!session || session.user_id !== claims.id) throw new Error('INVALID_REFRESH_TOKEN');
    const user = await this.users.findByEmail(claims.email);
    if (!user || user.id !== claims.id) throw new Error('INVALID_REFRESH_TOKEN');
    // A password change ends every session (they are also revoked then); belt and braces.
    if (user.password_changed_at && claims.issuedAt < Math.floor(new Date(user.password_changed_at).getTime() / 1000)) {
      throw new Error('INVALID_REFRESH_TOKEN');
    }
    await this.sessions.touch(session.id, expiry());
    const tokens = this.tokensFor({ id: user.id, email: user.email, sessionId: session.id });
    return { ...tokens, user: { id: user.id, email: user.email } };
  }

  async list(userId: string, currentSessionId: string | undefined): Promise<SessionView[]> {
    const rows = await this.sessions.listLive(userId);
    return rows.map((row: SessionRow) => ({
      id: row.id,
      device: describeDevice(row.user_agent),
      createdAt: new Date(row.created_at).toISOString(),
      lastUsedAt: new Date(row.last_used_at).toISOString(),
      current: row.id === currentSessionId,
    }));
  }

  /** Ends one of the user's sessions; SESSION_NOT_FOUND if it isn't theirs or already ended. */
  async revoke(userId: string, sessionId: string): Promise<void> {
    const ended = await this.sessions.revoke(userId, { only: sessionId });
    if (ended.length === 0) throw new Error('SESSION_NOT_FOUND');
    await this.markRevoked(ended);
  }

  /** "Sign out everywhere else": every session but the current one. Returns how many ended. */
  async revokeOthers(userId: string, currentSessionId: string | undefined): Promise<number> {
    const ended = await this.sessions.revoke(userId, { except: currentSessionId });
    await this.markRevoked(ended);
    return ended.length;
  }

  /** Every session (a password reset); the caller may run it inside its own transaction first. */
  async revokeAll(userId: string): Promise<number> {
    const ended = await this.sessions.revoke(userId);
    await this.markRevoked(ended);
    return ended.length;
  }

  /** Sign out: ends the session the refresh token belongs to, if it is valid. Never throws. */
  async endByRefreshToken(rawRefreshToken: string | undefined): Promise<void> {
    if (!rawRefreshToken) return;
    try {
      const claims = verifyRefreshToken(rawRefreshToken);
      if (!claims.sessionId) return;
      const ended = await this.sessions.revoke(claims.id, { only: claims.sessionId });
      await this.markRevoked(ended);
    } catch {
      // An invalid or expired token has no session to end.
    }
  }

  /** True when the session behind an access token has ended (checked on every authenticated request). */
  static async isRevoked(sessionId: string): Promise<boolean> {
    return (await getRedis().exists(revokedKey(sessionId))) === 1;
  }

  private async markRevoked(sessionIds: string[]): Promise<void> {
    if (sessionIds.length === 0) return;
    const redis = getRedis();
    await Promise.all(sessionIds.map((id) => redis.set(revokedKey(id), '1', 'EX', REVOKED_MARKER_SECONDS)));
  }

  private tokensFor(user: { id: string; email: string; sessionId: string }): SessionTokens {
    return { sessionId: user.sessionId, accessToken: signAccessToken(user), refreshToken: signRefreshToken(user) };
  }
}
