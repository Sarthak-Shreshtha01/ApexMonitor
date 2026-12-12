import { Request, Response } from 'express';
import { PlatformHealthService, PublicStatus } from '@shared/services/platform-health.service';
import { errorBody, successBody } from '@shared/http/api-contract';
import { isShuttingDown } from '@shared/lifecycle';

const healthService = new PlatformHealthService();

/** The public status is cached briefly so a busy status page can't load the databases. */
export const STATUS_CACHE_MS = 15_000;
let cachedStatus: { at: number; value: PublicStatus } | null = null;
export function resetStatusCacheForTests(): void {
  cachedStatus = null;
}

export class PlatformController {
  health = (_req: Request, res: Response): void => {
    res.status(200).json(
      successBody(res, {
        status: 'ok',
        timestamp: new Date().toISOString(),
      }),
    );
  };

  ready = async (_req: Request, res: Response): Promise<void> => {
    // During shutdown, tell the load balancer to stop sending traffic here.
    if (isShuttingDown()) {
      res.status(503).json(errorBody(res, 'SERVICE_UNAVAILABLE', 'Shutting down'));
      return;
    }
    try {
      const snapshot = await healthService.snapshot();
      const isReady = Object.values(snapshot.services).every((status) => status === 'ok');
      res.status(isReady ? 200 : 503).json(
        successBody(res, {
          ready: isReady,
          snapshot,
        }),
      );
    } catch {
      res.status(503).json(errorBody(res, 'SERVICE_UNAVAILABLE', 'Platform is not ready'));
    }
  };

  /** Public: component states for the status page and external uptime monitors. Always 200. */
  status = async (_req: Request, res: Response): Promise<void> => {
    const now = Date.now();
    if (!cachedStatus || now - cachedStatus.at > STATUS_CACHE_MS) {
      try {
        cachedStatus = { at: now, value: await healthService.publicStatus(now) };
      } catch {
        const down = 'down' as const;
        cachedStatus = {
          at: now,
          value: {
            status: down,
            updatedAt: new Date(now).toISOString(),
            components: [
              { id: 'app', name: 'Dashboard and API', status: down },
              { id: 'ingest', name: 'Data ingestion', status: down },
              { id: 'alerts', name: 'Alert evaluation', status: down },
              { id: 'notifications', name: 'Alert notifications', status: down },
            ],
          },
        };
      }
    }
    res.setHeader('Cache-Control', 'public, max-age=15');
    res.status(200).json(successBody(res, cachedStatus.value));
  };

  metrics = async (_req: Request, res: Response): Promise<void> => {
    try {
      const snapshot = await healthService.snapshot();
      res.status(200).json(
        successBody(res, {
          uptimeSeconds: snapshot.uptimeSeconds,
          memoryUsageMb: snapshot.memoryUsageMb,
          services: snapshot.services,
          queues: snapshot.queues,
        }),
      );
    } catch {
      res.status(503).json(errorBody(res, 'SERVICE_UNAVAILABLE', 'Unable to read platform metrics'));
    }
  };
}
