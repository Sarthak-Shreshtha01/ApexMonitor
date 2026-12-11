'use client';

import { useQuery } from '@tanstack/react-query';
import { alertsService } from '@/features/alerts/api/alerts.service';
import { useProjectStore } from '@/features/projects/state/project.store';

/**
 * The active project's alert rules, refreshed every 30 s, for the header status and the
 * sidebar badge. Shares its cache with the Alerts page.
 */
export function useFiringAlerts() {
  const projectId = useProjectStore((s) => s.activeProjectId);
  const query = useQuery({
    queryKey: ['alerts', 'rules', projectId],
    queryFn: () => alertsService.listRules(projectId!),
    enabled: !!projectId,
    refetchInterval: 30_000,
  });
  const rules = query.data ?? [];
  const firing = rules.filter((r) => r.state === 'firing');
  return { isLoading: query.isLoading, isError: query.isError, ruleCount: rules.length, firing };
}
