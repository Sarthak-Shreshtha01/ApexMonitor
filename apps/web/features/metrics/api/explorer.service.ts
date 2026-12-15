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

/** GET /metrics/endpoints: every endpoint, this window and the one before. */
export interface EndpointCompare {
  method: string;
  endpoint: string;
  current: WindowStats;
  previous: WindowStats;
}

/** GET /metrics/heatmap: requests per hour per latency band (`bandsMs` are upper bounds; one more open band). */
export interface LatencyHeatmap {
  timeframe: string;
  bandsMs: number[];
  hours: { bucket: string; requests: number; counts: number[] }[];
}

type Vital = 'lcp' | 'fcp' | 'ttfb';
export interface VitalDistribution {
  p75: number;
  samples: number;
  good: number;
  needsImprovement: number;
  poor: number;
}
export interface VitalBreakdown {
  samples: number;
  lcpP75: number;
  fcpP75: number;
  ttfbP75: number;
  poorLcpShare: number;
}
export interface Engagement {
  pageViews: number;
  visitors: number;
  sessions: number;
  bounceRate: number;
  pagesPerSession: number;
  medianSessionSeconds: number;
}
/** GET /rum/insights: Speed Insights and engagement from raw browser events (kept `rawRetentionDays`). */
export interface RumInsights {
  timeframe: string;
  rawRetentionDays: number;
  thresholds: Record<Vital, [number, number]>;
  score: number | null;
  vitals: Record<Vital, VitalDistribution>;
  trend: { bucket: string; lcp: number; fcp: number; ttfb: number; samples: number }[];
  routes: (VitalBreakdown & { path: string; views: number })[];
  devices: (VitalBreakdown & { device: string })[];
  countries: (VitalBreakdown & { country: string })[];
  os: { os: string; views: number }[];
  engagement: Engagement;
  /** Null when the window before is older than the raw events are kept. */
  previous: Engagement | null;
  audienceCountries: { country: string; views: number; visitors: number; sessions: number }[];
  /** Page views per bin for the busiest countries; the rest are summed as `other`. */
  countryTrend: { countries: string[]; points: ({ bucket: string } & Record<string, number | string>)[] };
  entryPages: { path: string; sessions: number }[];
  exitPages: { path: string; sessions: number }[];
  /** Page views per UTC hour of day, 0–23. */
  hourOfDay: number[];
}

export const explorerService = {
  endpointsCompare: async (projectId: string, timeframe: string): Promise<EndpointCompare[]> =>
    (await apiClient.get<{ endpoints: EndpointCompare[] }>(ENDPOINTS.metrics.endpoints, { params: { projectId, timeframe, limit: 300 } }))
      .data.endpoints,
  heatmap: async (projectId: string, timeframe: string): Promise<LatencyHeatmap> =>
    (await apiClient.get<LatencyHeatmap>(ENDPOINTS.metrics.heatmap, { params: { projectId, timeframe } })).data,
  rumInsights: async (projectId: string, timeframe: string): Promise<RumInsights> =>
    (await apiClient.get<RumInsights>(ENDPOINTS.rum.insights, { params: { projectId, timeframe } })).data,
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
