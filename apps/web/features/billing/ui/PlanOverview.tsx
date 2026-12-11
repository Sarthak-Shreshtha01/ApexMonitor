'use client';

import { useQuery } from '@tanstack/react-query';
import { projectsService } from '@/features/projects/api/projects.service';
import { useProjectStore } from '@/features/projects/state/project.store';
import { formatDate } from '@/shared/format/dates';

const formatPlan = (plan: string): string => plan.charAt(0).toUpperCase() + plan.slice(1).toLowerCase();

/** The active project's plan and limits, straight from the API. Paid plans aren't sold yet. */
export function PlanOverview() {
  const activeProjectId = useProjectStore((state) => state.activeProjectId);
  const projectsQuery = useQuery({ queryKey: ['projects'], queryFn: () => projectsService.listMine() });
  const project = projectsQuery.data?.find((p) => p.id === activeProjectId) ?? projectsQuery.data?.[0];

  return (
    <div className="mx-auto w-full max-w-2xl space-y-6">
      <header className="space-y-2">
        <h1 className="text-2xl font-bold tracking-tight text-white">Billing</h1>
        <p className="text-sm text-neutral-400">
          ApexMonitor is free while it&apos;s in beta. Paid plans aren&apos;t available yet, so there is nothing to pay.
        </p>
      </header>

      <section aria-labelledby="current-plan-heading" className="rounded-lg border border-neutral-800 bg-[#0f0f0f] p-5 sm:p-6 space-y-5">
        <h2 id="current-plan-heading" className="text-xs font-bold uppercase tracking-widest text-neutral-400">
          Current plan
        </h2>

        {projectsQuery.isLoading ? (
          <p className="text-sm text-neutral-400">Loading…</p>
        ) : projectsQuery.isError ? (
          <p className="text-sm text-error">Couldn&apos;t load your plan. Try refreshing the page.</p>
        ) : !project ? (
          <p className="text-sm text-neutral-400">Create a project to see its plan.</p>
        ) : (
          <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <dt className="text-[10px] font-bold uppercase tracking-widest text-neutral-400">Project</dt>
              <dd className="mt-1 truncate text-sm text-white">{project.name}</dd>
            </div>
            <div>
              <dt className="text-[10px] font-bold uppercase tracking-widest text-neutral-400">Plan</dt>
              <dd className="mt-1 text-sm text-white">{formatPlan(project.plan)}</dd>
              {project.planExpiresAt && (
                <dd className="mt-1 text-[11px] text-neutral-400">Paid until {formatDate(project.planExpiresAt)}</dd>
              )}
            </div>
            <div>
              <dt className="text-[10px] font-bold uppercase tracking-widest text-neutral-400">Ingest rate limit</dt>
              <dd className="mt-1 text-sm text-white">{project.rateLimitRpm.toLocaleString('en-US')} req/min</dd>
            </div>
            <div>
              <dt className="text-[10px] font-bold uppercase tracking-widest text-neutral-400">Request log retention</dt>
              <dd className="mt-1 text-sm text-white">{project.logRetentionDays} days</dd>
            </div>
          </dl>
        )}
      </section>
    </div>
  );
}
