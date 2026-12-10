import { NextFunction, Request, RequestHandler, Response } from 'express';
import { API_PREFIX } from '@shared/constants/endpoints';

/** When the v1 aliases were deprecated, and the earliest date they may be removed (ADR-0007). */
export const ALIASES_DEPRECATED_AT = new Date('2026-12-10T00:00:00Z');
export const ALIASES_SUNSET_AT = new Date('2027-06-30T00:00:00Z');

/**
 * Marks a route as a deprecated alias of a canonical one. The request is still served (by the
 * canonical handler); the response says so in standard headers:
 * `Deprecation` (RFC 9745), `Sunset` (RFC 8594) and `Link: <…>; rel="successor-version"`.
 *
 * `successor` gets the request so it can fill path parameters, e.g. the project id.
 */
export function deprecatedAlias(successor: (req: Request) => string): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Deprecation', `@${Math.floor(ALIASES_DEPRECATED_AT.getTime() / 1000)}`);
    res.setHeader('Sunset', ALIASES_SUNSET_AT.toUTCString());
    res.setHeader('Link', `<${API_PREFIX}${successor(req)}>; rel="successor-version"`);
    next();
  };
}
