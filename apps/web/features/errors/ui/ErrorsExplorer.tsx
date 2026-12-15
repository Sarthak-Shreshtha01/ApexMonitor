'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { useProjectStore } from '@/features/projects/state/project.store';
import { useDashboardStore } from '@/features/dashboard/state/dashboard.store';
import { explorerService, type ErrorGroup } from '@/features/metrics/api/explorer.service';
import { formatCount, formatPercent } from '@/shared/format/metrics';
import { statusMeaning, statusName } from '@/shared/format/http-status';
import { formatAgo, formatDateTime } from '@/shared/format/dates';
import { statusTone, TONE_TEXT_CLASS } from '@/shared/format/severity';
import { ROUTES } from '@/shared/routes/routes';
import { Badge, PageContainer, PageHeader, Panel, StatCard } from '@/shared/ui/Page';
import { Sparkline } from '@/shared/ui/charts/Sparkline';
import { CHART } from '@/shared/ui/charts/chartColors';

type Filter = 'all' | '5xx' | '4xx' | 'new';
const FILTERS: { key: Filter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: '5xx', label: 'Server (5xx)' },
  { key: '4xx', label: 'Client (4xx)' },
  { key: 'new', label: 'New' },
];

const matches = (g: ErrorGroup, f: Filter) =>
  f === 'all' || (f === 'new' && g.isNew) || (f === '5xx' && g.statusCode >= 500) || (f === '4xx' && g.statusCode < 500);

/** Failed requests grouped by endpoint and status code, worst first: an errors inbox. */
export function ErrorsExplorer() {
  const projectId = useProjectStore((s) => s.activeProjectId);
  const timeframe = useDashboardStore((s) => s.timeframe);
  const [filter, setFilter] = useState<Filter>('all');
  // Read once per mount for "x min ago"; the query refreshes every 30 s anyway.
  const [now] = useState(() => Date.now());
  const query = useQuery({
    queryKey: ['metrics', 'errors', projectId, timeframe],
    queryFn: () => explorerService.errors(projectId!, timeframe),
    enabled: !!projectId,
    refetchInterval: 30_000,
  });

  const groups = useMemo(() => query.data?.groups ?? [], [query.data?.groups]);
  const shown = groups.filter((g) => matches(g, filter));
  const server = groups.filter((g) => g.statusCode >= 500).reduce((n, g) => n + g.count, 0);
  const fresh = groups.filter((g) => g.isNew);
  const bin = query.data?.binHours === 24 ? 'day' : 'hour';

  return (
    <PageContainer>
      <PageHeader
        title="Errors"
        description={`Failed requests (4xx and 5xx) in the last ${timeframe}, grouped by endpoint and status code. "New" means none in the ${timeframe} before.`}
      />

      {query.isLoading ? (
        <p className="text-sm text-secondary">Loading…</p>
      ) : query.isError || !query.data ? (
        <p role="alert" className="text-sm text-error">
          Couldn&apos;t load errors. Try refreshing the page.
        </p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard label="Failed requests" value={formatCount(query.data.totalErrors)} hint={`in the last ${timeframe}`} />
            <StatCard
              label="Server errors (5xx)"
              value={formatCount(server)}
              valueTone={server > 0 ? 'bad' : 'good'}
              hint="the API's own failures"
            />
            <StatCard label="Error groups" value={groups.length} hint="endpoint × status code" />
            <StatCard
              label="New groups"
              value={fresh.length}
              valueTone={fresh.length > 0 ? 'warn' : 'neutral'}
              hint={fresh.length > 0 ? 'started in this timeframe' : 'nothing new'}
            />
          </div>

          <Panel
            id="error-groups"
            title="Error groups"
            description={`Worst first. The trend shows errors per ${bin}.`}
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
            {shown.length === 0 ? (
              <p className="px-5 pb-5 text-sm text-secondary">
                {groups.length === 0 ? `No failed requests in the last ${timeframe}.` : 'No group matches this filter.'}
              </p>
            ) : (
              <ul aria-label="Error groups" className="divide-y divide-outline-variant border-t border-outline-variant">
                {shown.map((g) => (
                  <li
                    key={`${g.method} ${g.endpoint} ${g.statusCode}`}
                    className="grid grid-cols-1 gap-3 px-5 py-3 sm:grid-cols-[1fr_9rem_8rem]"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`tabular-nums text-sm font-semibold ${TONE_TEXT_CLASS[statusTone(g.statusCode)]}`}>
                          {g.statusCode} {statusName(g.statusCode)}
                        </span>
                        {g.isNew ? <Badge tone="warn">New</Badge> : null}
                      </div>
                      <Link
                        href={ROUTES.dashboard.endpoint(g.method, g.endpoint)}
                        className="mt-0.5 flex min-w-0 items-center gap-2 hover:text-primary"
                      >
                        <span className="shrink-0 font-mono text-[11px] text-muted">{g.method}</span>
                        <span className="truncate font-mono text-[13px] text-on-surface">{g.endpoint}</span>
                      </Link>
                      <p className="mt-1 text-xs text-secondary">
                        {statusMeaning(g.statusCode)} Last seen{' '}
                        <time dateTime={g.lastSeen} title={formatDateTime(g.lastSeen)}>
                          {formatAgo(g.lastSeen, now)}
                        </time>
                        {g.firstSeen ? (
                          <>
                            , first in this timeframe{' '}
                            <time dateTime={g.firstSeen} title={formatDateTime(g.firstSeen)}>
                              {formatAgo(g.firstSeen, now)}
                            </time>
                          </>
                        ) : null}
                        .
                      </p>
                    </div>
                    <Sparkline values={g.trend} color={g.statusCode >= 500 ? CHART.error : CHART.warning} className="self-center" />
                    <div className="text-left sm:text-right">
                      <p className="text-lg font-semibold tabular-nums text-on-surface">{formatCount(g.count)}</p>
                      <p className="text-xs text-secondary">
                        {g.errorRate === null ? `${formatPercent(g.share)} of errors` : `${formatPercent(g.errorRate)} of its requests`}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          <p className="text-xs text-secondary">
            Request logs carry the status code but no error message or stack trace, so errors are grouped by endpoint and status.
          </p>
        </>
      )}
    </PageContainer>
  );
}
