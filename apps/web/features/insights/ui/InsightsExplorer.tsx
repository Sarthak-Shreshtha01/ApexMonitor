'use client';

import Link from 'next/link';
import { formatLatency } from '@/shared/format/metrics';
import { formatDateTime } from '@/shared/format/dates';
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { detectChanges } from '@/features/insights/model/changes';
import { analysisUrl, windowAround } from '@/features/analysis/model/links';
import { ChangesList } from '@/features/insights/ui/ChangesList';
import { useEndpointsCompare } from '@/features/metrics/hooks/useExplorer';
import { useDashboardStore } from '@/features/dashboard/state/dashboard.store';
import { insightsService, type InsightItem } from '@/features/traffic/api/insights.service';
import { useProjectStore } from '@/features/projects/state/project.store';
import { apiErrorMessage } from '@/shared/api/errors';
import { logsSearchUrl } from '@/shared/routes/routes';
import { PageContainer, PageHeader, Panel } from '@/shared/ui/Page';

const ms = (value: unknown): string => (typeof value === 'number' ? formatLatency(value) : '—');

function change(insight: InsightItem): string {
  const { currentP99, baselineP99 } = insight.metadata as { currentP99?: number; baselineP99?: number };
  if (typeof currentP99 !== 'number' || typeof baselineP99 !== 'number' || baselineP99 <= 0) return '—';
  return `${(currentP99 / baselineP99).toFixed(1)}×`;
}

const when = (iso: string): string => formatDateTime(iso);

/** Anomalies the server's detector recorded for the active project (`GET /api/v1/insights`). */
export function InsightsExplorer() {
  const projectId = useProjectStore((state) => state.activeProjectId);
  const insightsQuery = useQuery({
    queryKey: ['insights', 'page', projectId],
    queryFn: () => insightsService.list(projectId!, 50),
    enabled: !!projectId,
    refetchInterval: 60_000,
  });
  const insights = insightsQuery.data ?? [];
  const timeframe = useDashboardStore((state) => state.timeframe);
  const compare = useEndpointsCompare();
  const changes = useMemo(() => detectChanges(compare.data ?? []), [compare.data]);
  const regressions = changes.filter((c) => c.regression);
  const improvements = changes.filter((c) => !c.regression);

  return (
    <PageContainer>
      <PageHeader
        title="Insights"
        description="What got worse or better against the period before, and sudden slowdowns the anomaly detector caught as they happened."
      />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Panel
          id="regressions"
          title="Regressions"
          description={`Endpoints with more errors, slower p95, or traffic that stopped, last ${timeframe} against the ${timeframe} before. Biggest impact first.`}
        >
          <ChangesList changes={regressions} limit={15} empty={compare.isLoading ? 'Loading…' : 'No regressions.'} />
        </Panel>
        <Panel
          id="improvements"
          title="Improvements and traffic shifts"
          description="Faster, fewer errors, new endpoints and traffic swings."
        >
          <ChangesList changes={improvements} limit={15} empty={compare.isLoading ? 'Loading…' : 'Nothing moved noticeably.'} />
        </Panel>
      </div>

      <section
        aria-labelledby="insights-heading"
        className="min-w-0 max-w-full overflow-hidden rounded-xl border border-outline-variant bg-surface"
      >
        <h2 id="insights-heading" className="px-5 pt-4 text-sm font-semibold text-on-surface">
          Detected anomalies
        </h2>
        <p className="px-5 pb-3 text-xs text-secondary">p99 well above the endpoint&apos;s recent baseline, checked every minute.</p>
        {insightsQuery.isError ? (
          <p role="alert" className="p-6 text-sm text-error">
            {apiErrorMessage(insightsQuery.error, 'Could not load insights.')}
          </p>
        ) : null}
        {/* relative: the sr-only header label is absolutely positioned and widened the page. */}
        <div className="relative overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-surface-container text-xs font-medium text-secondary">
              <tr>
                <th scope="col" className="px-4 sm:px-5 py-3">
                  Detected
                </th>
                <th scope="col" className="px-4 sm:px-5 py-3">
                  Endpoint
                </th>
                <th scope="col" className="px-4 sm:px-5 py-3 text-right">
                  p99
                </th>
                <th scope="col" className="hidden md:table-cell px-4 sm:px-5 py-3 text-right">
                  Usual p99
                </th>
                <th scope="col" className="hidden sm:table-cell px-4 sm:px-5 py-3 text-right">
                  Change
                </th>
                <th scope="col" className="px-4 sm:px-5 py-3">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {insights.map((insight) => {
                const meta = insight.metadata as { method?: string; currentP99?: number; baselineP99?: number };
                return (
                  <tr key={insight.id} className="border-t border-outline-variant hover:bg-surface-container-low transition-colors">
                    <td className="px-4 sm:px-5 py-3 text-xs text-secondary whitespace-nowrap">{when(insight.createdAt)}</td>
                    <td className="px-4 sm:px-5 py-3 font-mono text-[13px] text-on-surface break-all">
                      {meta.method ? <span className="mr-2 text-[11px] text-muted">{meta.method}</span> : null}
                      {insight.endpoint ?? '—'}
                    </td>
                    <td className="px-4 sm:px-5 py-3 text-right font-mono text-xs text-error whitespace-nowrap">{ms(meta.currentP99)}</td>
                    <td className="hidden md:table-cell px-4 sm:px-5 py-3 text-right font-mono text-xs text-secondary whitespace-nowrap">
                      {ms(meta.baselineP99)}
                    </td>
                    <td className="hidden sm:table-cell px-4 sm:px-5 py-3 text-right">
                      <span className="inline-block rounded-md border border-error/30 bg-error/10 px-2 py-0.5 font-mono text-xs text-error">
                        {change(insight)}
                      </span>
                    </td>
                    <td className="px-4 sm:px-5 py-3 text-right whitespace-nowrap">
                      {insight.endpoint ? (
                        <span className="inline-flex gap-3">
                          <Link
                            href={analysisUrl({ ...windowAround(insight.createdAt), method: meta.method, endpoint: insight.endpoint })}
                            className="text-xs font-semibold text-primary hover:underline"
                          >
                            Analyse
                          </Link>
                          <Link href={logsSearchUrl(insight.endpoint)} className="text-xs font-semibold text-primary hover:underline">
                            View logs
                          </Link>
                        </span>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
              {!insightsQuery.isLoading && !insightsQuery.isError && insights.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-10 text-center text-sm text-secondary">
                    No slowdowns detected yet. They appear here, and on Live traffic, as soon as one happens.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>
      <p className="text-xs text-secondary max-w-3xl">
        How it works: every minute each endpoint&apos;s p99 latency is compared with its own last 30 minutes. A jump far outside that range,
        and above a small noise floor, is recorded here (at most once per endpoint every 5 minutes).
      </p>
    </PageContainer>
  );
}
