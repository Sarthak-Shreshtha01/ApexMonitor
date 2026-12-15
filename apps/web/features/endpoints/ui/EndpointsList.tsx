'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { ArrowDown, Search } from 'lucide-react';
import { useProjectStore } from '@/features/projects/state/project.store';
import { useDashboardStore } from '@/features/dashboard/state/dashboard.store';
import { explorerService, type EndpointRow } from '@/features/metrics/api/explorer.service';
import { formatCount, formatLatency, formatPercent } from '@/shared/format/metrics';
import { errorRateTone, latencyTone, TONE_TEXT_CLASS } from '@/shared/format/severity';
import { ROUTES } from '@/shared/routes/routes';
import { INPUT, PageContainer, PageHeader, Panel } from '@/shared/ui/Page';

type SortKey = 'requests' | 'errorRate' | 'p95' | 'p99' | 'avg';
const SORTS: { key: SortKey; label: string }[] = [
  { key: 'requests', label: 'Requests' },
  { key: 'errorRate', label: 'Error rate' },
  { key: 'avg', label: 'Avg' },
  { key: 'p95', label: 'p95' },
  { key: 'p99', label: 'p99' },
];

const errorRate = (r: EndpointRow) => (r.request_count > 0 ? (r.error_count / r.request_count) * 100 : 0);
const sortValue: Record<SortKey, (r: EndpointRow) => number> = {
  requests: (r) => r.request_count,
  errorRate,
  avg: (r) => r.avg_ms,
  p95: (r) => r.p95_ms,
  p99: (r) => r.p99_ms,
};

/** Every endpoint in the timeframe: find one, sort by what hurts, open it. */
export function EndpointsList() {
  const projectId = useProjectStore((s) => s.activeProjectId);
  const timeframe = useDashboardStore((s) => s.timeframe);
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<SortKey>('requests');
  const query = useQuery({
    queryKey: ['metrics', 'endpoints', projectId, timeframe],
    queryFn: () => explorerService.endpoints(projectId!, timeframe),
    enabled: !!projectId,
  });

  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return (query.data ?? [])
      .filter((r) => !term || `${r.method} ${r.endpoint}`.toLowerCase().includes(term))
      .sort((a, b) => sortValue[sort](b) - sortValue[sort](a));
  }, [query.data, search, sort]);

  return (
    <PageContainer>
      <PageHeader
        title="Endpoints"
        description={`Every endpoint that received requests in the last ${timeframe}. Open one for its latency, status codes, slowest requests and clients.`}
      />
      <Panel
        id="endpoints"
        title={query.data ? `${query.data.length} endpoint${query.data.length === 1 ? '' : 's'}` : 'Endpoints'}
        description="Latency percentiles are merged over all requests (not averaged per hour)."
        bodyClassName="pt-3"
        actions={
          <div className="relative w-full sm:w-72">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
            <input
              type="search"
              aria-label="Filter endpoints"
              placeholder="Filter by path or method"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className={`${INPUT} pl-9`}
            />
          </div>
        }
      >
        {query.isLoading ? (
          <p className="px-5 pb-5 text-sm text-secondary">Loading…</p>
        ) : query.isError ? (
          <p role="alert" className="px-5 pb-5 text-sm text-error">
            Couldn&apos;t load endpoints. Try refreshing the page.
          </p>
        ) : rows.length === 0 ? (
          <p className="px-5 pb-5 text-sm text-secondary">
            {search ? `No endpoint matches “${search}”.` : `No requests in the last ${timeframe}.`}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-y border-outline-variant text-xs text-secondary">
                  <th scope="col" className="px-4 sm:px-5 py-2 font-medium">
                    Endpoint
                  </th>
                  {SORTS.map((s) => (
                    <th
                      key={s.key}
                      scope="col"
                      aria-sort={sort === s.key ? 'descending' : 'none'}
                      className={`px-3 py-2 text-right font-medium ${s.key === 'avg' || s.key === 'p95' ? 'hidden md:table-cell' : ''} ${s.key === 'p99' ? 'hidden sm:table-cell' : ''}`}
                    >
                      <button
                        type="button"
                        onClick={() => setSort(s.key)}
                        className={`inline-flex items-center gap-1 whitespace-nowrap hover:text-on-surface ${sort === s.key ? 'text-on-surface' : ''}`}
                      >
                        {s.label}
                        {sort === s.key ? <ArrowDown className="h-3 w-3" aria-hidden /> : null}
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-outline-variant">
                {rows.map((r) => {
                  const rate = errorRate(r);
                  return (
                    <tr key={`${r.method} ${r.endpoint}`} className="hover:bg-surface-container">
                      <td className="max-w-0 w-full px-4 sm:px-5 py-2">
                        <Link
                          href={ROUTES.dashboard.endpoint(r.method, r.endpoint)}
                          className="flex min-w-0 items-center gap-2 rounded focus-visible:outline-2 focus-visible:outline-primary"
                        >
                          <span className="w-14 shrink-0 font-mono text-[11px] font-medium text-muted">{r.method}</span>
                          <span className="truncate font-mono text-[13px] text-on-surface hover:text-primary">{r.endpoint}</span>
                        </Link>
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatCount(r.request_count)}</td>
                      <td className={`px-3 py-2 text-right tabular-nums ${TONE_TEXT_CLASS[errorRateTone(rate, r.request_count)]}`}>
                        {formatPercent(Number(rate.toFixed(2)))}
                      </td>
                      <td className={`hidden md:table-cell px-3 py-2 text-right tabular-nums ${TONE_TEXT_CLASS[latencyTone(r.avg_ms)]}`}>
                        {formatLatency(r.avg_ms)}
                      </td>
                      <td className={`hidden md:table-cell px-3 py-2 text-right tabular-nums ${TONE_TEXT_CLASS[latencyTone(r.p95_ms)]}`}>
                        {formatLatency(r.p95_ms)}
                      </td>
                      <td
                        className={`hidden sm:table-cell px-3 sm:pr-5 py-2 text-right tabular-nums ${TONE_TEXT_CLASS[latencyTone(r.p99_ms)]}`}
                      >
                        {formatLatency(r.p99_ms)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </PageContainer>
  );
}
