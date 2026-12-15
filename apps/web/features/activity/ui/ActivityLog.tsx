'use client';

import { useMemo, useState } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Bell, CreditCard, FolderCog, Key, Users, type LucideIcon, Activity as ActivityIcon } from 'lucide-react';
import { useActiveProject } from '@/features/projects/hooks/useActiveProject';
import { explorerService } from '@/features/metrics/api/explorer.service';
import { teamService } from '@/features/settings/api/team.service';
import { activityCategory, describeActivity } from '@/features/activity/model/describe';
import { formatDateTime } from '@/shared/format/dates';
import { BUTTON, PageContainer, PageHeader, Panel } from '@/shared/ui/Page';

type Category = ReturnType<typeof activityCategory>;
const FILTERS: { key: Category | 'all'; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'keys', label: 'Keys' },
  { key: 'team', label: 'Team' },
  { key: 'alerts', label: 'Alerts' },
  { key: 'billing', label: 'Billing' },
  { key: 'project', label: 'Project' },
];
const ICONS: Record<Category, LucideIcon> = {
  keys: Key,
  team: Users,
  alerts: Bell,
  billing: CreditCard,
  project: FolderCog,
  other: ActivityIcon,
};

/** Who changed what in the project, newest first (the audit log). Owners only, like the API. */
export function ActivityLog() {
  const project = useActiveProject();
  const isOwner = project?.role === 'owner';
  const [filter, setFilter] = useState<Category | 'all'>('all');
  const members = useQuery({
    queryKey: ['projectMembers', project?.id],
    queryFn: () => teamService.listMembers(project!.id),
    enabled: !!project,
  });
  const log = useInfiniteQuery({
    queryKey: ['activity', project?.id],
    queryFn: ({ pageParam }) => explorerService.activity(project!.id, pageParam),
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (last) => last.nextBefore ?? undefined,
    enabled: !!project && isOwner,
  });

  const nameOf = useMemo(() => {
    const names = new Map((members.data ?? []).map((m) => [m.userId, m.name]));
    return (id: string) => names.get(id);
  }, [members.data]);
  const events = (log.data?.pages ?? []).flatMap((p) => p.events).filter((e) => filter === 'all' || activityCategory(e.action) === filter);

  return (
    <PageContainer className="max-w-4xl">
      <PageHeader
        title="Activity"
        description={`Changes to ${project?.name ?? 'this project'}: keys, team, alerts, billing and settings, with who made them and when.`}
      />
      {!project ? null : !isOwner ? (
        <Panel>
          <p className="text-sm text-secondary">Only owners of the project can see its activity.</p>
        </Panel>
      ) : (
        <Panel
          id="activity"
          title="History"
          description="Newest first. Kept as long as the project exists."
          bodyClassName="pt-3"
          actions={
            <div role="group" aria-label="Show" className="flex flex-wrap gap-1">
              {FILTERS.map((f) => (
                <button
                  key={f.key}
                  type="button"
                  aria-pressed={filter === f.key}
                  onClick={() => setFilter(f.key)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium ${filter === f.key ? 'bg-primary/15 text-on-surface ring-1 ring-primary/40' : 'text-secondary hover:text-on-surface'}`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          }
        >
          {log.isLoading ? (
            <p className="px-5 pb-5 text-sm text-secondary">Loading…</p>
          ) : log.isError ? (
            <p role="alert" className="px-5 pb-5 text-sm text-error">
              Couldn&apos;t load the activity. Try refreshing the page.
            </p>
          ) : events.length === 0 ? (
            <p className="px-5 pb-5 text-sm text-secondary">
              {filter === 'all' ? 'Nothing has changed yet.' : 'Nothing of this kind yet.'}
            </p>
          ) : (
            <ol aria-label="Activity" className="divide-y divide-outline-variant border-t border-outline-variant">
              {events.map((e) => {
                const Icon = ICONS[activityCategory(e.action)];
                return (
                  <li key={e.id} className="flex gap-3 px-5 py-3">
                    <Icon className="mt-0.5 h-4 w-4 shrink-0 text-secondary" aria-hidden />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm text-on-surface">
                        <span className="font-medium">{e.actor?.name ?? 'System'}</span> {describeActivity(e, nameOf)}
                      </p>
                      <p className="mt-0.5 text-xs text-secondary">
                        <time dateTime={e.createdAt}>{formatDateTime(e.createdAt)}</time>
                        {e.actor ? <> · {e.actor.email}</> : null}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
          {log.hasNextPage ? (
            <div className="border-t border-outline-variant p-4 text-center">
              <button type="button" className={BUTTON.secondary} disabled={log.isFetchingNextPage} onClick={() => void log.fetchNextPage()}>
                {log.isFetchingNextPage ? 'Loading…' : 'Show older'}
              </button>
            </div>
          ) : null}
        </Panel>
      )}
    </PageContainer>
  );
}
