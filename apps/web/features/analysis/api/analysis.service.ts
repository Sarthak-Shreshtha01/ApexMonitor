import { apiClient } from '@/shared/api/apiClient';
import { ENDPOINTS } from '@/shared/api/endpoints';

export type Dimension = 'endpoint' | 'status' | 'region' | 'client' | 'userAgent' | 'sdkVersion' | 'tag';
export interface Side {
  requests: number;
  errors: number;
  serverErrors: number;
  p95: number | null;
}
export interface BreakdownRow {
  value: string;
  incident: Side;
  baseline: Side;
}
export interface Finding {
  kind: 'concentrated' | 'new' | 'error_rate_up' | 'slower' | 'traffic_surge' | 'dominant_client';
  dimension: Dimension | 'overall';
  value: string;
  text: string;
  score: number;
  evidence: { incident: Side; baseline: Side; errorShare?: number; trafficShare?: number; baselineTrafficShare?: number };
}
interface WindowTotals {
  requests: number;
  errors: number;
  errorRate: number;
  p95: number | null;
  requestsPerMinute: number;
}
export interface Analysis {
  window: { from: string; to: string };
  baseline: { from: string; to: string };
  scope: { method: string | null; endpoint: string | null; text: string };
  overall: { incident: WindowTotals; baseline: WindowTotals };
  summary: string;
  findings: Finding[];
  dimensions: Record<Dimension, BreakdownRow[]>;
  ai: { available: boolean };
}
export interface AnalysisParams {
  from: string;
  to: string;
  method?: string | null;
  endpoint?: string | null;
}

const clean = (p: AnalysisParams) => ({
  from: p.from,
  to: p.to,
  ...(p.method ? { method: p.method } : {}),
  ...(p.endpoint ? { endpoint: p.endpoint } : {}),
});

export const analysisService = {
  get: async (projectId: string, p: AnalysisParams): Promise<Analysis> =>
    (await apiClient.get<Analysis>(ENDPOINTS.analysis.root, { params: { projectId, ...clean(p) } })).data,
  ai: async (projectId: string, p: AnalysisParams): Promise<{ summary: string | null; declined: boolean }> =>
    (await apiClient.post<{ summary: string | null; declined: boolean }>(ENDPOINTS.analysis.ai, { projectId, ...clean(p) })).data,
};
