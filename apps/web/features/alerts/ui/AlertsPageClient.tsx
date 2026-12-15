'use client';

import { useProjectStore } from '@/features/projects/state/project.store';
import { AlertRuleBuilder } from './AlertRuleBuilder';
import { AlertRulesList } from './AlertRulesList';
import { TriggerHistory } from './TriggerHistory';
import { RemediationRuns } from './RemediationRuns';
import { PageContainer, PageHeader } from '@/shared/ui/Page';

export function AlertsPageClient() {
  const projectId = useProjectStore((state) => state.activeProjectId);
  const projectName = useProjectStore((state) => state.projects.find((p) => p.id === state.activeProjectId)?.name);
  // Rules are created and changed by owners; the API refuses developers (KI-52).
  const canManage = useProjectStore((state) => state.projects.find((p) => p.id === state.activeProjectId)?.role) === 'owner';

  if (!projectId) {
    return (
      <PageContainer>
        <PageHeader title="Alerts" />
        <p className="text-sm text-secondary">Select or create a project to manage its alerts.</p>
      </PageContainer>
    );
  }

  return (
    <PageContainer>
      <PageHeader
        title="Alerts"
        description={`Rules for ${projectName ?? projectId}, checked every minute. Each one notifies when it fires and again when it recovers.`}
      />
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.4fr)_minmax(320px,1fr)] gap-8 items-start">
        <div className="space-y-8 min-w-0">
          <AlertRulesList projectId={projectId} canManage={canManage} />
          {canManage ? (
            <AlertRuleBuilder projectId={projectId} />
          ) : (
            <p className="text-sm text-secondary">Only project owners can create, pause or delete alert rules.</p>
          )}
        </div>
        <div className="space-y-8 min-w-0">
          <TriggerHistory projectId={projectId} />
          <RemediationRuns projectId={projectId} />
        </div>
      </div>
    </PageContainer>
  );
}
