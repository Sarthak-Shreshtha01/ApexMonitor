import { apiClient } from '@/shared/api/apiClient';
import { ENDPOINTS } from '@/shared/api/endpoints';

export type InsightSeverity = 'info' | 'warning' | 'critical';

export interface InsightItem {
  id: number;
  projectId: string;
  endpoint: string | null;
  severity: InsightSeverity;
  type: string;
  message: string;
  metadata: Record<string, unknown>;
  isRead: boolean;
  createdAt: string;
}

interface InsightsResponse {
  projectId: string;
  insights: InsightItem[];
}

export const insightsService = {
  async list(projectId: string, limit = 8): Promise<InsightItem[]> {
    const response = await apiClient.get<InsightsResponse>(ENDPOINTS.insights.list, {
      params: { projectId, limit },
    });

    return response.data.insights;
  },
};

export interface LiveInsight {
  type: string;
  endpoint: string;
  message: string;
  timestamp: number;
}

/**
 * The newest insight pushed over the socket, in front of the stored ones, unless it is already
 * stored (the list refreshes every few seconds, so the same anomaly used to appear twice).
 */
export function mergeLiveInsight(stored: InsightItem[], live: LiveInsight | null, projectId: string, max = 8): InsightItem[] {
  if (!live) return stored.slice(0, max);
  const alreadyStored = stored.some((item) => item.endpoint === live.endpoint && item.message === live.message);
  if (alreadyStored) return stored.slice(0, max);
  const liveItem: InsightItem = {
    id: -1,
    projectId,
    endpoint: live.endpoint,
    severity: live.type === 'error_surge' ? 'critical' : 'warning',
    type: live.type,
    message: live.message,
    metadata: {},
    isRead: false,
    createdAt: new Date(live.timestamp).toISOString(),
  };
  return [liveItem, ...stored].slice(0, max);
}
