import { apiClient } from '@/shared/api/apiClient';
import { ENDPOINTS } from '@/shared/api/endpoints';

export interface WindowStats {
  requests: number;
  errors: number;
  errorRate: number;
  p50: number;
  p95: number;
  p99: number;
  avg: number;
  apdex: number;
}

export interface SampledRequest {
  reqId: string;
  statusCode: number;
  latencyMs: number;
  timestamp: string;
  /** A hash of the client IP (the raw address is never stored). */
  ip: string;
  region: string;
}

export interface Breakdown {
  requests: number;
  errorRate: number;
  avgLatency: number;
}

/** GET /metrics/endpoint: one endpoint this window, against the window before. */
export interface EndpointDetail {
  method: string;
  endpoint: string;
  timeframe: string;
  summary: WindowStats & { requestsPerMinute: number };
  previous: WindowStats;
  series: { bucket: string; requests: number; errors: number; p50: number; p95: number; p99: number }[];
  statusCodes: { statusCode: number; count: number; share: number }[];
  latencyDistribution: { fromMs: number; toMs: number | null; count: number }[];
  slowest: SampledRequest[];
  recentErrors: SampledRequest[];
  clients: (Breakdown & { ip: string })[];
  userAgents: (Breakdown & { userAgent: string })[];
  regions: (Breakdown & { region: string })[];
}

export interface ErrorGroup {
  method: string;
  endpoint: string;
  statusCode: number;
  count: number;
  /** Of all errors in the window. */
  share: number;
  /** Of the endpoint's requests; null when its traffic isn't aggregated yet. */
  errorRate: number | null;
  firstSeen: string | null;
  lastSeen: string;
  /** None in the window before this one. */
  isNew: boolean;
  /** Errors per bin (`binHours`), oldest first. */
  trend: number[];
}

export interface ErrorGroups {
  timeframe: string;
  totalErrors: number;
  binHours: number;
  groups: ErrorGroup[];
}

/** Rows of GET /metrics/latency: every endpoint, busiest first. */
export interface EndpointRow {
  endpoint: string;
  method: string;
  request_count: number;
  error_count: number;
  p50_ms: number;
  p95_ms: number;
  p99_ms: number;
  avg_ms: number;
}

export interface ActivityEvent {
  id: number;
  action: string;
  resourceType: string;
  resourceId: string | null;
  metadata: Record<string, unknown>;
  ipAddress: string | null;
  createdAt: string;
  actor: { id: string; name: string; email: string } | null;
}

export const explorerService = {
  endpoints: async (projectId: string, timeframe: string): Promise<EndpointRow[]> =>
    (await apiClient.get<EndpointRow[]>(ENDPOINTS.metrics.latency, { params: { projectId, timeframe, limit: 200 } })).data.map((r) => ({
      ...r,
      request_count: Number(r.request_count),
      error_count: Number(r.error_count),
      p50_ms: Number(r.p50_ms),
      p95_ms: Number(r.p95_ms),
      p99_ms: Number(r.p99_ms),
      avg_ms: Number(r.avg_ms),
    })),
  endpoint: async (projectId: string, timeframe: string, method: string, endpoint: string): Promise<EndpointDetail> =>
    (await apiClient.get<EndpointDetail>(ENDPOINTS.metrics.endpoint, { params: { projectId, timeframe, method, endpoint } })).data,
  errors: async (projectId: string, timeframe: string): Promise<ErrorGroups> =>
    (await apiClient.get<ErrorGroups>(ENDPOINTS.metrics.errors, { params: { projectId, timeframe } })).data,
  activity: async (projectId: string, before?: number): Promise<{ events: ActivityEvent[]; nextBefore: number | null }> =>
    (
      await apiClient.get<{ events: ActivityEvent[]; nextBefore: number | null }>(ENDPOINTS.projects.activity(projectId), {
        params: { before, limit: 50 },
      })
    ).data,
};
