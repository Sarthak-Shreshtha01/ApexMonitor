import { Request, Response, NextFunction } from 'express';
import { verifyAccessToken } from '@shared/auth/tokens';
import { errorBody } from '@shared/http/api-contract';
import { isRowLevelSecurityActive, runInTenantScope } from '@shared/tenancy/tenant-scope';
import { getPg } from '@infrastructure/db/postgres';
import { SessionService } from '@modules/auth/session.service';

// Extend Express Request type
declare global {
  namespace Express {
    interface Request {
      user?: { id: string; email: string; sessionId?: string };
    }
  }
}

/** Projects the user belongs to: the rows their queries may see under row-level security. */
async function memberProjectIds(userId: string): Promise<string[]> {
  const { rows } = await getPg().query<{ project_id: string }>(`SELECT project_id FROM project_members WHERE user_id = $1`, [userId]);
  return rows.map((r) => r.project_id);
}

/**
 * Requires a valid **access** token. Refresh and OAuth-state tokens are rejected.
 * With row-level security active, the rest of the request runs in the user's tenant scope.
 */
export const requireAuth = async (req: Request, res: Response, next: NextFunction) => {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json(errorBody(res, 'UNAUTHORIZED', 'Missing JWT Token'));
  }

  const token = authHeader.slice('Bearer '.length).trim();

  try {
    req.user = verifyAccessToken(token);
  } catch {
    return res.status(401).json(errorBody(res, 'UNAUTHORIZED', 'Invalid or expired token'));
  }

  // A signed-out session's access tokens stop at once, not when they expire (up to 15 min later).
  if (req.user.sessionId) {
    try {
      if (await SessionService.isRevoked(req.user.sessionId)) {
        return res.status(401).json(errorBody(res, 'UNAUTHORIZED', 'This session has been signed out'));
      }
    } catch (error) {
      // Redis down: the token is still signed and unexpired, so let it through rather than lock everyone out.
      console.error('[require-auth] session revocation check failed:', (error as Error).message);
    }
  }

  if (!isRowLevelSecurityActive()) return next();
  let projectIds: string[];
  try {
    projectIds = await memberProjectIds(req.user.id);
  } catch (error) {
    return next(error);
  }
  return runInTenantScope({ userId: req.user.id, projectIds }, next);
};
