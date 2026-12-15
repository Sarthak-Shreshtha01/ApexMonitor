import { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { errorBody } from '@shared/http/api-contract';

const knownErrorMap: Record<string, { status: number; code: string; message: string }> = {
  EMAIL_IN_USE: { status: 409, code: 'CONFLICT', message: 'Email is already in use' },
  INVALID_CREDENTIALS: { status: 401, code: 'UNAUTHORIZED', message: 'Invalid credentials' },
  INVALID_REFRESH_TOKEN: { status: 401, code: 'UNAUTHORIZED', message: 'Invalid refresh token' },
  INVALID_ACCOUNT_TOKEN: { status: 400, code: 'INVALID_TOKEN', message: 'This link is invalid, expired or already used' },
  USER_NOT_FOUND: { status: 404, code: 'NOT_FOUND', message: 'User not found' },
  EMAIL_NOT_VERIFIED: { status: 403, code: 'EMAIL_NOT_VERIFIED', message: 'Confirm your email address first (Settings → Resend link)' },
  ALERT_EMAIL_NOT_MEMBER: {
    status: 400,
    code: 'VALIDATION_ERROR',
    message: 'Alert email can only go to a member of this project who has confirmed that address',
  },
  PROJECT_ACCESS_DENIED: { status: 403, code: 'FORBIDDEN', message: 'Project access denied' },
  NOT_BILLING_OWNER: {
    status: 403,
    code: 'NOT_BILLING_OWNER',
    message: 'Only the person who pays for this project can move its bill to someone else. You can take it onto your own plan.',
  },
  BILLING_OWNER_MUST_BE_OWNER: {
    status: 400,
    code: 'BILLING_OWNER_MUST_BE_OWNER',
    message: 'Only an owner of the project can pay for it.',
  },
  BILLING_OWNER_CHANGED: { status: 409, code: 'CONFLICT', message: 'Billing for this project just changed. Reload and try again.' },
  RATE_LIMITED: { status: 429, code: 'RATE_LIMIT_EXCEEDED', message: 'Rate limit exceeded (events per minute for this project)' },
  KEY_NOT_FOUND: { status: 404, code: 'NOT_FOUND', message: 'Key not found' },
  TRACE_NOT_FOUND: { status: 404, code: 'NOT_FOUND', message: 'Trace not found' },
  PROJECT_NOT_FOUND: { status: 404, code: 'NOT_FOUND', message: 'Project not found' },
  BILLING_NOT_CONFIGURED: { status: 503, code: 'SERVICE_UNAVAILABLE', message: 'Billing is not configured on this server' },
  AUTOPAY_ALREADY_ACTIVE: { status: 409, code: 'CONFLICT', message: 'AutoPay is already set up for this account' },
  AUTOPAY_NOT_ACTIVE: { status: 409, code: 'CONFLICT', message: 'There is no AutoPay mandate to cancel' },
  INVOICE_NOT_FOUND: { status: 404, code: 'NOT_FOUND', message: 'Invoice not found' },
  MFA_ALREADY_ENABLED: { status: 409, code: 'CONFLICT', message: 'Two-factor sign-in is already on' },
  MFA_NOT_ENABLED: { status: 409, code: 'CONFLICT', message: 'Two-factor sign-in is not on' },
  MFA_SETUP_EXPIRED: { status: 400, code: 'VALIDATION_ERROR', message: 'The setup expired. Start again to get a new key.' },
  // 400, not 401: a wrong code in Settings must not look like an expired session to the dashboard.
  INVALID_MFA_CODE: { status: 400, code: 'INVALID_MFA_CODE', message: 'That code is not right. Try the current code from your app.' },
  ALREADY_MEMBER: { status: 409, code: 'CONFLICT', message: 'That person is already a member of this project' },
  TOO_MANY_INVITATIONS: { status: 409, code: 'CONFLICT', message: 'This project has too many pending invitations. Revoke some first.' },
  INVITATION_NOT_FOUND: { status: 404, code: 'NOT_FOUND', message: 'Invitation not found' },
  ANALYSIS_OUTSIDE_RETENTION: {
    status: 400,
    code: 'VALIDATION_ERROR',
    message: 'Request logs for that window are no longer kept (90 days)',
  },
  AI_UNAVAILABLE: { status: 503, code: 'SERVICE_UNAVAILABLE', message: 'AI summaries are not set up on this server (ANTHROPIC_API_KEY)' },
  AI_FAILED: { status: 502, code: 'BAD_GATEWAY', message: 'The AI summary could not be generated. Try again later.' },
  SLO_NOT_FOUND: { status: 404, code: 'NOT_FOUND', message: 'Objective not found' },
  SLO_THRESHOLD_LATENCY_ONLY: { status: 400, code: 'VALIDATION_ERROR', message: 'Only latency objectives have a threshold' },
  SLO_LIMIT_REACHED: { status: 409, code: 'CONFLICT', message: 'A project can have at most 50 objectives' },
  SESSION_NOT_FOUND: { status: 404, code: 'NOT_FOUND', message: 'Session not found or already signed out' },
  INVALID_INVITATION: { status: 400, code: 'INVALID_TOKEN', message: 'This invitation is invalid, expired, revoked or already used' },
  INVITATION_EMAIL_MISMATCH: {
    status: 403,
    code: 'INVITATION_EMAIL_MISMATCH',
    message: 'This invitation is for a different email address. Sign in with the address it was sent to.',
  },
  INVALID_SIGNATURE: { status: 401, code: 'UNAUTHORIZED', message: 'Invalid webhook signature' },
  INVALID_WEBHOOK_PAYLOAD: { status: 400, code: 'VALIDATION_ERROR', message: 'Webhook payload is not valid base64 JSON' },
};

function getRequestId(req: Request): string {
  return String((req as Request & { id?: string }).id ?? req.headers['x-request-id'] ?? 'unknown');
}

export function notFoundHandler(req: Request, res: Response): void {
  res.status(404).json(errorBody(res, 'NOT_FOUND', `Route ${req.method} ${req.originalUrl} not found`));
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction): void {
  const requestId = getRequestId(req);

  if (err instanceof ZodError) {
    res.status(400).json(errorBody(res, 'VALIDATION_ERROR', 'Request validation failed', err.flatten()));
    return;
  }

  // Errors from express.json() (body-parser) carry their own HTTP status: malformed JSON is
  // a client error (400), an oversized body 413, an unsupported charset 415.
  const parserError = bodyParserError(err);
  if (parserError) {
    res.status(parserError.status).json(errorBody(res, parserError.code, parserError.message));
    return;
  }

  // Message broker down or pushing back: the batch was NOT accepted, so the client should retry.
  if (err instanceof Error && err.name === 'BrokerUnavailableError') {
    res.setHeader('Retry-After', '5');
    res.status(503).json(errorBody(res, 'SERVICE_UNAVAILABLE', 'Ingestion is temporarily unavailable; retry shortly'));
    return;
  }

  // Rate limited: tell the client when to come back.
  if (err instanceof Error && err.name === 'RateLimitedError') {
    const { limit, retryAfterSeconds } = (err as Error & { decision: { limit: number; retryAfterSeconds: number } }).decision;
    res.setHeader('Retry-After', String(retryAfterSeconds));
    res.setHeader('X-RateLimit-Limit', String(limit));
    res.setHeader('X-RateLimit-Remaining', '0');
  }

  if (err instanceof Error && knownErrorMap[err.message]) {
    const mapped = knownErrorMap[err.message];
    res.status(mapped.status).json(errorBody(res, mapped.code, mapped.message));
    return;
  }

  console.error('Unhandled API error', {
    requestId,
    method: req.method,
    path: req.originalUrl,
    error: err instanceof Error ? { message: err.message, stack: err.stack } : String(err),
  });

  res.status(500).json(errorBody(res, 'INTERNAL_ERROR', 'Unexpected server error'));
}

function bodyParserError(err: unknown): { status: number; code: string; message: string } | null {
  if (!(err instanceof Error)) return null;
  const { type, status } = err as Error & { type?: string; status?: number };
  if (typeof type !== 'string') return null;
  if (!['entity.', 'charset.', 'encoding.'].some((prefix) => type.startsWith(prefix))) return null;
  if (type === 'entity.parse.failed') return { status: 400, code: 'VALIDATION_ERROR', message: 'Request body is not valid JSON' };
  if (type === 'entity.too.large') return { status: 413, code: 'PAYLOAD_TOO_LARGE', message: 'Request body is too large (limit 2 MB)' };
  if (type === 'charset.unsupported' || type === 'encoding.unsupported') {
    return { status: 415, code: 'UNSUPPORTED_MEDIA_TYPE', message: 'Unsupported request body encoding' };
  }
  const code = typeof status === 'number' && status >= 400 && status < 500 ? status : 400;
  return { status: code, code: 'VALIDATION_ERROR', message: 'Request body could not be read' };
}
