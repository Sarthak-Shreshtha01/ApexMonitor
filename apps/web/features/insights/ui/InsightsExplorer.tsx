'use client';

import Link from 'next/link';
import { formatLatency } from '@/shared/format/metrics';
import { formatDateTime } from '@/shared/format/dates';
import { useQuery } from '@tanstack/react-query';
import { insightsService, type InsightItem } from '@/features/traffic/api/insights.service';
import { useProjectStore } from '@/features/projects/state/project.store';
import { apiErrorMessage } from '@/shared/api/errors';
import { logsSearchUrl } from '@/shared/routes/routes';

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

  return (
    <div className="p-4 sm:p-8 max-w-7xl mx-auto space-y-6 min-w-0 w-full">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-white">Insights</h1>
        <p className="mt-1 text-sm text-secondary max-w-3xl">
          Latency anomalies found automatically. Every minute, each endpoint&apos;s p99 is compared with its own 30-minute baseline; a jump
          well outside that baseline and above a noise floor is recorded here (at most once per endpoint every 5 minutes).
        </p>
      </div>

      <section
        aria-labelledby="insights-heading"
        className="min-w-0 max-w-full rounded-lg border border-outline-variant bg-surface-container-low"
      >
        <h2 id="insights-heading" className="sr-only">
          Detected anomalies
        </h2>
        {insightsQuery.isError ? (
          <p role="alert" className="p-6 text-sm text-error">
            {apiErrorMessage(insightsQuery.error, 'Could not load insights.')}
          </p>
        ) : null}
        {/* relative: the sr-only header label is absolutely positioned and widened the page. */}
        <div className="relative overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-[10px] uppercase tracking-widest text-secondary">
              <tr>
                <th className="p-3">Detected</th>
                <th className="p-3">Endpoint</th>
                <th className="p-3 text-right">p99</th>
                <th className="p-3 text-right">Baseline p99</th>
                <th className="p-3 text-right">Change</th>
                <th className="p-3">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {insights.map((insight) => {
                const meta = insight.metadata as { method?: string; currentP99?: number; baselineP99?: number };
                return (
                  <tr key={insight.id} className="border-t border-outline-variant">
                    <td className="p-3 text-secondary whitespace-nowrap">{when(insight.createdAt)}</td>
                    <td className="p-3 font-mono text-white break-all">
                      {meta.method ? <span className="mr-2 text-secondary">{meta.method}</span> : null}
                      {insight.endpoint ?? '—'}
                    </td>
                    <td className="p-3 text-right font-mono text-error">{ms(meta.currentP99)}</td>
                    <td className="p-3 text-right font-mono text-secondary">{ms(meta.baselineP99)}</td>
                    <td className="p-3 text-right font-mono text-white">{change(insight)}</td>
                    <td className="p-3 text-right">
                      {insight.endpoint ? (
                        <Link href={logsSearchUrl(insight.endpoint)} className="font-bold text-primary hover:underline">
                          View logs
                        </Link>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
              {!insightsQuery.isLoading && !insightsQuery.isError && insights.length === 0 ? (
                <tr>
                  <td colSpan={6} className="p-6 text-sm text-secondary">
                    No anomalies detected in this project yet.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
