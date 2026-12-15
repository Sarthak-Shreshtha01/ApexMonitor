'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowDown, Search } from 'lucide-react';
import { useDashboardStore } from '@/features/dashboard/state/dashboard.store';
import type { EndpointCompare } from '@/features/metrics/api/explorer.service';
import { useEndpointsCompare } from '@/features/metrics/hooks/useExplorer';
import { compareTo } from '@/shared/format/compare';
import { formatCount, formatLatency, formatPercent } from '@/shared/format/metrics';
import { errorRateTone, latencyTone, TONE_TEXT_CLASS } from '@/shared/format/severity';
import { ROUTES } from '@/shared/routes/routes';
import { INPUT, PageContainer, PageHeader, Panel } from '@/shared/ui/Page';

type SortKey = 'requests' | 'errorRate' | 'p50' | 'p95' | 'p99' | 'apdex';
const SORTS: { key: SortKey; label: string; hide?: string }[] = [
  { key: 'requests', label: 'Requests' },
  { key: 'errorRate', label: 'Error rate' },
  { key: 'p50', label: 'p50', hide: 'hidden lg:table-cell' },
  { key: 'p95', label: 'p95', hide: 'hidden md:table-cell' },
  { key: 'p99', label: 'p99', hide: 'hidden sm:table-cell' },
  { key: 'apdex', label: 'Apdex', hide: 'hidden lg:table-cell' },
];
/** Apdex sorts worst first; everything else biggest first. */
const sortValue: Record<SortKey, (r: EndpointCompare) => number> = {
  requests: (r) => r.current.requests,
  errorRate: (r) => r.current.errorRate,
  p50: (r) => r.current.p50,
  p95: (r) => r.current.p95,
  p99: (r) => r.current.p99,
  apdex: (r) => -r.current.apdex,
};

function Delta({ current, previous, worse, points }: { current: number; previous: number; worse?: boolean; points?: boolean }) {
  if (previous === 0 && current === 0) return null;
  const c = compareTo(current, previous, { higherIsWorse: worse, points });
  if (!c.text || c.text === 'no change') return null;
  return <span className={`block text-[10px] ${TONE_TEXT_CLASS[c.tone]}`}>{c.text}</span>;
}

/** Every endpoint in the timeframe: find one, sort by what hurts, open it. */
export function EndpointsList() {
  const timeframe = useDashboardStore((s) => s.timeframe);
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<SortKey>('requests');
  const query = useEndpointsCompare();
  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return (query.data ?? [])
      .filter((r) => r.current.requests > 0)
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
        title={query.data ? `${rows.length} endpoint${rows.length === 1 ? '' : 's'}` : 'Endpoints'}
        description={`Changes are against the ${timeframe} before. Latency percentiles are merged over all requests (not averaged per hour).`}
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
                      className={`px-3 py-2 text-right font-medium ${s.hide ?? ''}`}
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
                  const c = r.current;
                  const p = r.previous;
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
                      <td className="px-3 py-2 text-right tabular-nums">
                        {formatCount(c.requests)}
                        <Delta current={c.requests} previous={p.requests} />
                      </td>
                      <td className={`px-3 py-2 text-right tabular-nums ${TONE_TEXT_CLASS[errorRateTone(c.errorRate, c.requests)]}`}>
                        {formatPercent(c.errorRate)}
                        {p.requests > 0 ? <Delta current={c.errorRate} previous={p.errorRate} worse points /> : null}
                      </td>
                      <td className={`hidden lg:table-cell px-3 py-2 text-right tabular-nums ${TONE_TEXT_CLASS[latencyTone(c.p50)]}`}>
                        {formatLatency(c.p50)}
                      </td>
                      <td className={`hidden md:table-cell px-3 py-2 text-right tabular-nums ${TONE_TEXT_CLASS[latencyTone(c.p95)]}`}>
                        {formatLatency(c.p95)}
                        {p.requests > 0 ? <Delta current={c.p95} previous={p.p95} worse /> : null}
                      </td>
                      <td className={`hidden sm:table-cell px-3 py-2 text-right tabular-nums ${TONE_TEXT_CLASS[latencyTone(c.p99)]}`}>
                        {formatLatency(c.p99)}
                      </td>
                      <td
                        className={`hidden lg:table-cell px-3 sm:pr-5 py-2 text-right tabular-nums ${c.apdex >= 0.94 ? 'text-success' : c.apdex >= 0.85 ? 'text-warning' : 'text-error'}`}
                      >
                        {c.apdex.toFixed(2)}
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
