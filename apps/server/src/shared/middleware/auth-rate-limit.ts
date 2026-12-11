import crypto from 'crypto';
import { NextFunction, Request, Response } from 'express';
import { config } from '@config';
import { getRedis } from '@infrastructure/redis';
import { errorBody } from '@shared/http/api-contract';
import { takeFromBudget } from '@shared/rate-limit/sliding-window';

/** One client IP may make this many times more attempts than one email address (offices share an IP). */
export const AUTH_IP_MULTIPLIER = 5;

/**
 * Slows down password guessing and email flooding on the unauthenticated auth endpoints:
 * a sliding-window budget per email address (AUTH_RATE_LIMIT_RPM a minute) and per client IP
 * (five times that). `name` keeps each endpoint's budget separate. Redis trouble lets the
 * request through: an outage must not lock everyone out of signing in.
 */
export function authRateLimit(name: string) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const perEmail = config.AUTH_RATE_LIMIT_RPM;
    const checks: Array<[string, string, number]> = [[`auth:${name}:ip`, req.ip ?? 'unknown', perEmail * AUTH_IP_MULTIPLIER]];
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (email) checks.push([`auth:${name}:email`, crypto.createHash('sha256').update(email).digest('hex').slice(0, 32), perEmail]);

    let redis;
    try {
      redis = getRedis();
    } catch {
      return next();
    }
    for (const [scope, id, limit] of checks) {
      let decision;
      try {
        decision = await takeFromBudget(redis, scope, id, 1, limit);
      } catch (error) {
        console.warn('Auth rate limit unavailable; allowing the request', { error: (error as Error).message });
        return next();
      }
      if (!decision.allowed) {
        res.setHeader('Retry-After', String(decision.retryAfterSeconds));
        res.status(429).json(errorBody(res, 'RATE_LIMIT_EXCEEDED', 'Too many attempts. Wait a minute and try again.'));
        return;
      }
    }
    next();
  };
}
