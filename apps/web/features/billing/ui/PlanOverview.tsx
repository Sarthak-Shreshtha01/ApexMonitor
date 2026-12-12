'use client';

import { useQuery } from '@tanstack/react-query';
import { projectsService } from '@/features/projects/api/projects.service';
import { useProjectStore } from '@/features/projects/state/project.store';
import { formatDate } from '@/shared/format/dates';
import { PageContainer, PageHeader } from '@/shared/ui/Page';
import { SubscriptionPanel } from './SubscriptionPanel';

const formatPlan = (plan: string): string => plan.charAt(0).toUpperCase() + plan.slice(1).toLowerCase();

/** The active project's plan and limits, and the owner's PRO subscription (UPI AutoPay) and invoices. */
export function PlanOverview() {
  const activeProjectId = useProjectStore((state) => state.activeProjectId);
  const projectsQuery = useQuery({ queryKey: ['projects'], queryFn: () => projectsService.listMine() });
  const project = projectsQuery.data?.find((p) => p.id === activeProjectId) ?? projectsQuery.data?.[0];

  return (
    <PageContainer className="max-w-4xl">
      <PageHeader title="Billing" description="Plans belong to the project owner's account: PRO applies to every project they own." />

      <section aria-labelledby="current-plan-heading" className="rounded-xl border border-outline-variant bg-surface p-5 sm:p-6 space-y-5">
        <h2 id="current-plan-heading" className="text-sm font-semibold text-on-surface">
          Current plan
        </h2>

        {projectsQuery.isLoading ? (
          <p className="text-sm text-secondary">Loading…</p>
        ) : projectsQuery.isError ? (
          <p className="text-sm text-error">Couldn&apos;t load your plan. Try refreshing the page.</p>
        ) : !project ? (
          <p className="text-sm text-secondary">Create a project to see its plan.</p>
        ) : (
          <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <dt className="text-sm text-secondary">Project</dt>
              <dd className="mt-1 truncate text-base font-medium text-on-surface">{project.name}</dd>
            </div>
            <div>
              <dt className="text-sm text-secondary">Plan</dt>
              <dd className="mt-1 text-base font-medium text-on-surface">{formatPlan(project.plan)}</dd>
              {project.planExpiresAt && <dd className="mt-1 text-[11px] text-secondary">Paid until {formatDate(project.planExpiresAt)}</dd>}
            </div>
            <div>
              <dt className="text-sm text-secondary">Ingest rate limit</dt>
              <dd className="mt-1 text-base font-medium text-on-surface">{project.rateLimitRpm.toLocaleString('en-US')} req/min</dd>
            </div>
            <div>
              <dt className="text-sm text-secondary">Request log retention</dt>
              <dd className="mt-1 text-base font-medium text-on-surface">{project.logRetentionDays} days</dd>
            </div>
          </dl>
        )}
      </section>

      <SubscriptionPanel />
    </PageContainer>
  );
}
