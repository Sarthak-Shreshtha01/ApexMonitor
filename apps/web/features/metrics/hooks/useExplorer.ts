'use client';

import { useQuery } from '@tanstack/react-query';
import { useProjectStore } from '@/features/projects/state/project.store';
import { useDashboardStore } from '@/features/dashboard/state/dashboard.store';
import { explorerService } from '@/features/metrics/api/explorer.service';

/** Every endpoint in the global timeframe, against the window before. */
export function useEndpointsCompare(timeframeOverride?: string) {
  const projectId = useProjectStore((s) => s.activeProjectId);
  const globalTimeframe = useDashboardStore((s) => s.timeframe);
  const timeframe = timeframeOverride ?? globalTimeframe;
  return useQuery({
    queryKey: ['metrics', 'endpointsCompare', projectId, timeframe],
    queryFn: () => explorerService.endpointsCompare(projectId!, timeframe),
    enabled: !!projectId,
    refetchInterval: 60_000,
  });
}

export function useLatencyHeatmap() {
  const projectId = useProjectStore((s) => s.activeProjectId);
  const timeframe = useDashboardStore((s) => s.timeframe);
  return useQuery({
    queryKey: ['metrics', 'heatmap', projectId, timeframe],
    queryFn: () => explorerService.heatmap(projectId!, timeframe),
    enabled: !!projectId,
    refetchInterval: 60_000,
  });
}

export function useRumInsights() {
  const projectId = useProjectStore((s) => s.activeProjectId);
  const timeframe = useDashboardStore((s) => s.timeframe);
  return useQuery({
    queryKey: ['rum', 'insights', projectId, timeframe],
    queryFn: () => explorerService.rumInsights(projectId!, timeframe),
    enabled: !!projectId,
  });
}
