import { z } from 'zod';
import { TIMEFRAMES } from './metrics-query.dto';

export type Timeframe = (typeof TIMEFRAMES)[number];

/** Methods the request logs store. */
export const LOG_METHODS = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'] as const;

export const EndpointQueryDto = z.object({
  projectId: z.string(),
  timeframe: z.enum(TIMEFRAMES).default('24h'),
  method: z.preprocess((v) => (typeof v === 'string' ? v.toUpperCase() : v), z.enum(LOG_METHODS)),
  endpoint: z.string().min(1).max(512),
});
export type EndpointQuery = z.infer<typeof EndpointQueryDto>;

export const ErrorGroupsQueryDto = z.object({
  projectId: z.string(),
  timeframe: z.enum(TIMEFRAMES).default('24h'),
});
export type ErrorGroupsQuery = z.infer<typeof ErrorGroupsQueryDto>;

export const EndpointsCompareQueryDto = z.object({
  projectId: z.string(),
  timeframe: z.enum(TIMEFRAMES).default('24h'),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});

export const HeatmapQueryDto = z.object({
  projectId: z.string(),
  // Hourly columns: up to a week.
  timeframe: z.enum(['1h', '6h', '24h', '7d']).default('24h'),
  method: z.preprocess((v) => (typeof v === 'string' ? v.toUpperCase() : v), z.enum(LOG_METHODS)).optional(),
  endpoint: z.string().min(1).max(512).optional(),
});
