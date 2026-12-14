import { Request, Response, NextFunction } from 'express';
import { AuthService } from './auth.service';
import { parseCookieHeader } from '@shared/utils/cookie.utils';
import { errorBody, successBody } from '@shared/http/api-contract';
import { auditLogService } from '@shared/services/audit-log.service';
import { OAuthExchangeDto } from './dto/oauth.dto';
import { LoginDto } from '@modules/users/dto/user.dto';
import { MfaLoginDto } from './dto/mfa.dto';
import { SessionIdDto } from './dto/session.dto';
import { SessionService } from './session.service';
import { CSRF_HEADER, clearSessionCookies, REFRESH_COOKIE, sessionBody, setSessionCookies } from '@shared/auth/session-cookie';

export class AuthController {
  private service = new AuthService();
  private sessions = new SessionService();

  /** GET /auth/sessions: where you are signed in, newest use first; `current` marks this device. */
  public listSessions = async (req: Request, res: Response): Promise<void> => {
    const sessions = await this.sessions.list(req.user!.id, req.user!.sessionId);
    res.status(200).json(successBody(res, { sessions }));
  };

  /** DELETE /auth/sessions/:sessionId: signs that device out. */
  public revokeSession = async (req: Request, res: Response): Promise<void> => {
    const { sessionId } = SessionIdDto.parse(req.params);
    await this.sessions.revoke(req.user!.id, sessionId);
    void auditLogService.recordSafe({
      actorUserId: req.user!.id,
      action: 'auth.session_revoked',
      resourceType: 'user_session',
      resourceId: sessionId,
      ipAddress: req.ip,
      userAgent: req.get('user-agent') ?? null,
    });
    res.status(204).send();
  };

  /** POST /auth/sessions/revoke-others: signs out every device except this one. */
  public revokeOtherSessions = async (req: Request, res: Response): Promise<void> => {
    const ended = await this.sessions.revokeOthers(req.user!.id, req.user!.sessionId);
    void auditLogService.recordSafe({
      actorUserId: req.user!.id,
      action: 'auth.sessions_revoked',
      resourceType: 'user_session',
      resourceId: req.user!.id,
      metadata: { ended },
      ipAddress: req.ip,
      userAgent: req.get('user-agent') ?? null,
    });
    res.status(200).json(successBody(res, { ended }));
  };

  /** Which OAuth providers are configured, so the dashboard shows only working sign-in buttons. */
  public oauthProviders = async (_req: Request, res: Response): Promise<void> => {
    res.status(200).json(successBody(res, { providers: this.service.oauthProviders() }));
  };

  public oauthStart = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const provider = String(req.params.provider || '').toLowerCase();
      const mode = req.query.mode === 'register' ? 'register' : 'login';
      const authorizeUrl = await this.service.buildOAuthAuthorizationUrl(provider as 'google' | 'github', mode);
      res.redirect(authorizeUrl);
    } catch (error) {
      if (error instanceof Error && error.message === 'OAUTH_NOT_CONFIGURED') {
        res.status(503).json(errorBody(res, 'SERVICE_UNAVAILABLE', 'OAuth provider is not configured'));
        return;
      }
      if (error instanceof Error && error.message === 'UNSUPPORTED_PROVIDER') {
        res.status(400).json(errorBody(res, 'VALIDATION_ERROR', 'Unsupported OAuth provider'));
        return;
      }

      next(error);
    }
  };

  public oauthCallback = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const provider = String(req.params.provider || '').toLowerCase();
      const code = String(req.query.code || '');
      const state = String(req.query.state || '');

      if (!code || !state) {
        res.status(400).json(errorBody(res, 'VALIDATION_ERROR', 'Missing OAuth code/state'));
        return;
      }

      const result = await this.service.handleOAuthCallback(provider as 'google' | 'github', code, state);

      // Only a short-lived single-use code goes in the URL; the web app swaps it for
      // tokens with POST /auth/oauth/exchange.
      const loginCode = await this.service.createOAuthLoginCode(result);
      const redirectUrl = new URL(`${this.service.getFrontendUrl()}/oauth/callback`);
      redirectUrl.searchParams.set('code', loginCode);
      redirectUrl.searchParams.set('provider', provider);

      res.redirect(redirectUrl.toString());
    } catch (error) {
      if (error instanceof Error && error.message === 'OAUTH_NOT_CONFIGURED') {
        res.status(503).json(errorBody(res, 'SERVICE_UNAVAILABLE', 'OAuth provider is not configured'));
        return;
      }
      if (
        error instanceof Error &&
        (error.message === 'INVALID_OAUTH_STATE' ||
          error.message === 'OAUTH_EXCHANGE_FAILED' ||
          error.message === 'OAUTH_EMAIL_UNAVAILABLE' ||
          error.message === 'UNSUPPORTED_PROVIDER')
      ) {
        res.status(400).json(errorBody(res, 'VALIDATION_ERROR', 'OAuth sign-in failed'));
        return;
      }

      next(error);
    }
  };

  public oauthExchange = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const parsed = OAuthExchangeDto.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json(errorBody(res, 'VALIDATION_ERROR', 'A login code is required'));
        return;
      }

      const signedIn = await this.service.exchangeOAuthLoginCode(parsed.data.code);
      if ('mfaRequired' in signedIn) {
        res.status(200).json(successBody(res, signedIn));
        return;
      }
      const session = await this.sessions.open(signedIn.user, req.get('user-agent'));
      setSessionCookies(res, session.accessToken, session.refreshToken);
      res.status(200).json(successBody(res, { accessToken: session.accessToken }));
    } catch (error) {
      if (error instanceof Error && error.message === 'INVALID_OAUTH_CODE') {
        res.status(401).json(errorBody(res, 'UNAUTHORIZED', 'Login code is invalid, expired or already used'));
        return;
      }

      next(error);
    }
  };

  public login = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { email, password } = LoginDto.parse(req.body); // invalid → 400 via the error handler
      const result = await this.service.login(email, password);
      if ('mfaRequired' in result) {
        // Password right; no session until the second factor (POST /auth/login/2fa).
        res.status(200).json(successBody(res, result));
        return;
      }
      await this.startSession(req, res, result);
    } catch (error) {
      if (error instanceof Error && error.message === 'INVALID_CREDENTIALS') {
        res.status(401).json(errorBody(res, 'UNAUTHORIZED', 'Invalid email or password'));
        return;
      }

      next(error);
    }
  };

  /** Second step of a sign-in with two-factor on: the challenge token plus an app or recovery code. */
  public loginMfa = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { mfaToken, code } = MfaLoginDto.parse(req.body);
      const result = await this.service.completeMfaLogin(mfaToken, code);
      await this.startSession(req, res, result, true);
    } catch (error) {
      if (error instanceof Error && error.message === 'INVALID_MFA_TOKEN') {
        res.status(401).json(errorBody(res, 'MFA_EXPIRED', 'This sign-in expired. Enter your password again.'));
        return;
      }
      if (error instanceof Error && error.message === 'INVALID_MFA_CODE') {
        res.status(401).json(errorBody(res, 'INVALID_MFA_CODE', 'That code is not right. Try the current code from your app.'));
        return;
      }
      next(error);
    }
  };

  /** A sign-in fully succeeded: record the session, set its cookie, answer with its access token. */
  private async startSession(
    req: Request,
    res: Response,
    result: { accessToken: string; user: { id: string; email: string } },
    secondFactor = false,
  ): Promise<void> {
    const session = await this.sessions.open(result.user, req.get('user-agent'));
    result = { ...result, accessToken: session.accessToken };
    setSessionCookies(res, session.accessToken, session.refreshToken);
    void auditLogService.recordSafe({
      actorUserId: result.user.id,
      action: 'auth.login',
      resourceType: 'user_session',
      resourceId: result.user.id,
      metadata: { email: result.user.email, secondFactor },
      ipAddress: req.ip,
      userAgent: req.get('user-agent') ?? null,
    });
    res.status(200).json(successBody(res, sessionBody(result)));
  }

  public refresh = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      // The refresh token comes only from the httpOnly cookie (KI-42). Browsers send the cookie
      // automatically, so using it requires a custom header that other sites can't add without CORS.
      const refreshToken = parseCookieHeader(req.headers.cookie)[REFRESH_COOKIE];

      if (!refreshToken) {
        res.status(401).json(errorBody(res, 'UNAUTHORIZED', 'Missing refresh token'));
        return;
      }
      if (!req.get(CSRF_HEADER)) {
        res.status(403).json(errorBody(res, 'FORBIDDEN', `Refreshing with the session cookie requires the ${CSRF_HEADER} header`));
        return;
      }

      const result = await this.sessions.refresh(refreshToken);
      setSessionCookies(res, result.accessToken, result.refreshToken);
      res.status(200).json(successBody(res, { accessToken: result.accessToken }));
    } catch (error) {
      if (error instanceof Error && error.message === 'INVALID_REFRESH_TOKEN') {
        res.status(401).json(errorBody(res, 'UNAUTHORIZED', 'Invalid refresh token'));
        return;
      }

      next(error);
    }
  };

  public logout = async (_req: Request, res: Response): Promise<void> => {
    // Ends the session server-side too, so a copied refresh token stops working.
    await this.sessions.endByRefreshToken(parseCookieHeader(_req.headers.cookie)[REFRESH_COOKIE]);
    void auditLogService.recordSafe({
      actorUserId: _req.user?.id ?? null,
      action: 'auth.logout',
      resourceType: 'user_session',
      resourceId: _req.user?.id ?? null,
      ipAddress: _req.ip,
      userAgent: _req.get('user-agent') ?? null,
    });
    clearSessionCookies(res);
    res.status(204).send();
  };
}
