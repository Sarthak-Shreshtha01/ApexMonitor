'use client';

import { useQuery } from '@tanstack/react-query';
import { projectsService } from '@/features/projects/api/projects.service';
import { userService } from '@/features/settings/api/user.service';
import { ROUTES } from '@/shared/routes/routes';
import Link from 'next/link';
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
  const profileQuery = useQuery({ queryKey: ['userProfile'], queryFn: () => userService.getProfile() });
  // Your subscription only changes projects you pay for; say so when this one is billed to someone else.
  const billedToSomeoneElse = !!project && !!profileQuery.data && project.ownerUserId !== profileQuery.data.id;

  return (
    <PageContainer className="max-w-4xl">
      <PageHeader title="Billing" description="A plan belongs to the person who pays: PRO applies to every project billed to them." />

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
        {billedToSomeoneElse && (
          <p role="note" className="rounded-lg border border-outline-variant bg-surface-container px-4 py-3 text-sm text-secondary">
            {project.name} is billed to another member, so it uses their plan. Your subscription below covers the projects billed to you.
            {project.role === 'owner' && (
              <>
                {' '}
                To move this project onto your plan, use{' '}
                <Link href={ROUTES.dashboard.settings} className="font-medium text-primary hover:underline">
                  Settings → Project → Billed to
                </Link>
                .
              </>
            )}
          </p>
        )}
      </section>

      <SubscriptionPanel />
    </PageContainer>
  );
}
