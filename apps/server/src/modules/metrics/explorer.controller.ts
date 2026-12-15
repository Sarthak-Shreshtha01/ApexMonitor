import type { Request, Response } from 'express';
import { getRedis } from '@infrastructure/redis';
import { successBody } from '@shared/http/api-contract';
import { ExplorerRepository } from './explorer.repository';
import { EndpointQueryDto, EndpointsCompareQueryDto, ErrorGroupsQueryDto, HeatmapQueryDto } from './dto/explorer.dto';

/** Short cache: these pages are opened repeatedly while investigating; the metrics cache is cleared on aggregation. */
const CACHE_SECONDS = 20;

async function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  const redis = getRedis();
  const hit = await redis.get(key);
  if (hit) return JSON.parse(hit) as T;
  const data = await load();
  await redis.setex(key, CACHE_SECONDS, JSON.stringify(data));
  return data;
}

/** GET /metrics/endpoint and /metrics/errors. The project comes from the access check, never the query alone. */
export class ExplorerController {
  constructor(private readonly repo = new ExplorerRepository()) {}

  endpoint = async (req: Request, res: Response): Promise<void> => {
    const q = EndpointQueryDto.parse({ ...req.query, projectId: req.project!.id });
    // Keyed under metrics:<project>:… so MetricsService.invalidateCache clears it with the rest.
    const key = `metrics:${q.projectId}:endpoint:${q.timeframe}:${q.method}:${q.endpoint}`;
    res.status(200).json(successBody(res, await cached(key, () => this.repo.getEndpoint(q))));
  };

  errors = async (req: Request, res: Response): Promise<void> => {
    const q = ErrorGroupsQueryDto.parse({ ...req.query, projectId: req.project!.id });
    const key = `metrics:${q.projectId}:errors:${q.timeframe}`;
    res.status(200).json(successBody(res, await cached(key, () => this.repo.getErrorGroups(q))));
  };

  endpoints = async (req: Request, res: Response): Promise<void> => {
    const q = EndpointsCompareQueryDto.parse({ ...req.query, projectId: req.project!.id });
    const key = `metrics:${q.projectId}:endpoints:${q.timeframe}:${q.limit}`;
    res.status(200).json(successBody(res, await cached(key, () => this.repo.getEndpointsCompare(q))));
  };

  heatmap = async (req: Request, res: Response): Promise<void> => {
    const q = HeatmapQueryDto.parse({ ...req.query, projectId: req.project!.id });
    const key = `metrics:${q.projectId}:heatmap:${q.timeframe}:${q.method ?? ''}:${q.endpoint ?? ''}`;
    res.status(200).json(successBody(res, await cached(key, () => this.repo.getLatencyHeatmap(q))));
  };
}
