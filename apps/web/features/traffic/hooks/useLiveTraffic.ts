'use client';

import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { connectProjectSocket } from '@/shared/realtime/projectSocket';
import { useProjectStore } from '@/features/projects/state/project.store';
import { logsService } from '@/features/logs/api/logs.service';
import { insightsService, mergeLiveInsight } from '../api/insights.service';

/** `pulse:live` data (server: shared/live/live-window.ts). Rates cover the newest completed buckets. */
export interface LivePulse {
  bucketSeconds: number;
  windowSeconds: number;
  rps: number;
  errorRate: number;
  avgLatencyMs: number;
  activeAlerts: number;
  /** Oldest first: the last 5 minutes in `bucketSeconds` steps. */
  series: Array<{ t: number; requests: number; errors: number; avgMs: number }>;
  topEndpoints: Array<{ endpoint: string; requests: number; rps: number; errorRate: number; avgMs: number }>;
  latestInsight: { type: string; endpoint: string; message: string; timestamp: number } | null;
}

export type LiveConnection = 'connecting' | 'live' | 'offline';

/** How many requests the live tail shows, and how often it asks for new ones. */
export const TAIL_SIZE = 50;
export const TAIL_REFRESH_MS = 2000;

export function useLiveTraffic({ errorsOnly, paused }: { errorsOnly: boolean; paused: boolean }) {
  const projectId = useProjectStore((state) => state.activeProjectId);
  // Keyed by project, so switching projects starts empty without resetting state in an effect.
  const [live, setLive] = useState<{ projectId: string; pulse: LivePulse | null; connection: LiveConnection; receivedAt: number | null }>();
  // Pausing freezes what is shown without leaving the room (rejoining would blank the page).
  const pausedRef = useRef(paused);
  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);

  useEffect(() => {
    if (!projectId) return;
    const update = (patch: Partial<{ pulse: LivePulse | null; connection: LiveConnection; receivedAt: number | null }>) =>
      setLive((prev) => ({
        ...(prev?.projectId === projectId ? prev : { pulse: null, connection: 'connecting' as const, receivedAt: null }),
        ...patch,
        projectId,
      }));
    // "live" means joined: the server accepted our token for this project.
    const disconnect = connectProjectSocket<LivePulse>(projectId, {
      onJoined: () => update({ connection: 'live' }),
      onLeft: () => update({ connection: 'offline' }),
      onPulse: (event) => {
        if (pausedRef.current) return;
        update({ pulse: event.data, receivedAt: Date.now() });
      },
    });
    return () => disconnect();
  }, [projectId]);

  const current = live?.projectId === projectId ? live : undefined;
  const pulse = current?.pulse ?? null;
  const connection: LiveConnection = current?.connection ?? 'connecting';
  const receivedAt = current?.receivedAt ?? null;

  const tailQuery = useQuery({
    queryKey: ['traffic', 'tail', projectId, errorsOnly],
    queryFn: () =>
      logsService.list({ projectId: projectId!, page: 1, limit: TAIL_SIZE, ...(errorsOnly ? { statusClass: 'error' as const } : {}) }),
    enabled: !!projectId,
    refetchInterval: paused ? false : TAIL_REFRESH_MS,
    placeholderData: (previous) => previous,
  });

  const insightsQuery = useQuery({
    queryKey: ['traffic', 'insights', projectId],
    queryFn: () => insightsService.list(projectId!, 8),
    enabled: !!projectId,
    refetchInterval: 15_000,
  });

  return {
    projectId,
    pulse,
    connection,
    receivedAt,
    tailQuery,
    insights: mergeLiveInsight(insightsQuery.data ?? [], pulse?.latestInsight ?? null, projectId ?? 'unknown'),
    insightsLoading: insightsQuery.isLoading,
  };
}
