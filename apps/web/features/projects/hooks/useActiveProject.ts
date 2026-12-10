'use client';

import { useProjectStore } from '@/features/projects/state/project.store';
import type { ProjectSummary } from '@/features/projects/api/projects.service';

/** The project the dashboard is showing, or null before projects have loaded. */
export function useActiveProject(): ProjectSummary | null {
  return useProjectStore((state) => state.projects.find((project) => project.id === state.activeProjectId) ?? state.projects[0] ?? null);
}
