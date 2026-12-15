import type { Request, Response } from 'express';
import { z } from 'zod';
import { getRedis } from '@infrastructure/redis';
import { successBody } from '@shared/http/api-contract';
import { RUM_INSIGHT_HOURS, RumInsightsRepository, type RumInsightTimeframe } from './rum-insights.repository';

export const RumInsightsQueryDto = z.object({
  projectId: z.string(),
  // Raw browser events are kept a week, so no 30d.
  timeframe: z.enum(Object.keys(RUM_INSIGHT_HOURS) as [RumInsightTimeframe, ...RumInsightTimeframe[]]).default('24h'),
});

const CACHE_SECONDS = 30;

/** GET /rum/insights. The project comes from the access check, never the query alone. */
export class RumInsightsController {
  constructor(private readonly repo = new RumInsightsRepository()) {}

  insights = async (req: Request, res: Response): Promise<void> => {
    const q = RumInsightsQueryDto.parse({ ...req.query, projectId: req.project!.id });
    const redis = getRedis();
    const key = `rum:${q.projectId}:insights:${q.timeframe}`;
    const hit = await redis.get(key);
    if (hit) {
      res.status(200).json(successBody(res, JSON.parse(hit)));
      return;
    }
    const data = await this.repo.get(q);
    await redis.setex(key, CACHE_SECONDS, JSON.stringify(data));
    res.status(200).json(successBody(res, data));
  };
}
