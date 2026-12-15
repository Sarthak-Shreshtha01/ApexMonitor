'use client';

import { FormEvent, useEffect, useMemo, useState } from 'react';
import { getTimeRange } from '@/shared/time/timeRange';
import { formatLatency, formatPercent } from '@/shared/format/metrics';
import { useActiveProject } from '@/features/projects/hooks/useActiveProject';
import { useQuery } from '@tanstack/react-query';
import { StatusCode } from '@/shared/ui/StatusCode';
import { errorRateTone, latencyTone, statusTone, TONE_TEXT_CLASS } from '@/shared/format/severity';
import { Copy, Search } from 'lucide-react';
import Link from 'next/link';
import { connectProjectSocket } from '@/shared/realtime/projectSocket';
import { useProjectStore } from '@/features/projects/state/project.store';
import { useDashboardStore } from '@/features/dashboard/state/dashboard.store';
import { logsService, LogsQuery, LogItem, StatusClass } from '../api/logs.service';
import { ROUTES } from '@/shared/routes/routes';
import { formatDateTime, formatTimeOfDay } from '@/shared/format/dates';
import { PageContainer } from '@/shared/ui/Page';

const PAGE_SIZE = 25;

type DraftFilters = {
  method: '' | 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'OPTIONS';
  statusClass: '' | StatusClass;
  endpoint: string;
  search: string;
};

const EMPTY_FILTERS: DraftFilters = {
  method: '',
  statusClass: '',
  endpoint: '',
  search: '',
};

export interface LogsWindow {
  from: string;
  to: string;
}

export function LogsExplorer({
  initialSearch = '',
  initialStatusClass = '',
  initialEndpoint = '',
  window: fixedWindow = null,
}: {
  initialSearch?: string;
  initialStatusClass?: DraftFilters['statusClass'];
  initialEndpoint?: string;
  /** A fixed window (from an incident or a link) instead of the header's timeframe, until cleared. */
  window?: LogsWindow | null;
}) {
  const activeProject = useActiveProject();
  const activeProjectId = useProjectStore((state) => state.activeProjectId);
  const timeframe = useDashboardStore((state) => state.timeframe);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const initial = { ...EMPTY_FILTERS, search: initialSearch, statusClass: initialStatusClass, endpoint: initialEndpoint };
  const [draft, setDraft] = useState<DraftFilters>(initial);
  const [applied, setApplied] = useState<DraftFilters>(initial);
  const [windowRange, setWindowRange] = useState<LogsWindow | null>(fixedWindow);
  const [page, setPage] = useState(1);

  const queryParams: LogsQuery | null = useMemo(() => {
    if (!activeProjectId) return null;

    const range = windowRange ?? getTimeRange(timeframe);

    return {
      projectId: activeProjectId,
      method: applied.method || undefined,
      statusClass: applied.statusClass || undefined,
      endpoint: applied.endpoint || undefined,
      search: applied.search || undefined,
      from: range.from,
      to: range.to,
      page,
      limit: PAGE_SIZE,
    };
  }, [activeProjectId, applied, page, timeframe, windowRange]);

  const logsQuery = useQuery({
    queryKey: ['logs', queryParams],
    queryFn: () => logsService.list(queryParams as LogsQuery),
    enabled: !!queryParams,
    refetchInterval: 10000,
  });
  const refetchLogs = logsQuery.refetch;

  useEffect(() => {
    if (!activeProjectId) return;

    // New traffic for this project: reload the list (at most every 5 s while requests keep coming).
    return connectProjectSocket(activeProjectId, { onTraffic: () => void refetchLogs() });
  }, [activeProjectId, refetchLogs]);

  // A select changes the list at once; typed filters wait for Enter or "Apply filters".
  const setAndApply = (patch: Partial<DraftFilters>) => {
    setDraft((prev) => ({ ...prev, ...patch }));
    setApplied((prev) => ({ ...prev, ...patch }));
    setPage(1);
  };

  const onApplyFilters = (event: FormEvent) => {
    event.preventDefault();
    setPage(1);
    setApplied(draft);
  };

  const logs = logsQuery.data?.logs ?? [];
  const total = logsQuery.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const canPrev = page > 1;
  const canNext = page < totalPages;

  return (
    <PageContainer>
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 sm:gap-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-on-surface">Logs</h1>
          <p className="mt-1 text-secondary text-sm">
            {activeProject ? `Every request in ${activeProject.name}, newest first.` : 'Select a project to view logs.'}
          </p>
          {windowRange ? (
            <p className="mt-2 inline-flex flex-wrap items-center gap-2 rounded-md border border-outline-variant bg-surface-container px-2 py-1 text-xs text-secondary">
              {formatDateTime(windowRange.from)} – {formatDateTime(windowRange.to)}
              <button type="button" className="text-primary hover:underline" onClick={() => setWindowRange(null)}>
                Use the timeframe instead
              </button>
            </p>
          ) : null}
        </div>
        <div className="grid grid-cols-2 gap-3 sm:gap-4 w-full md:w-auto">
          <div className="bg-surface px-4 py-3 rounded-xl border border-outline-variant min-w-0">
            <p className="text-xs text-secondary mb-1">Error rate</p>
            <p
              className={`text-xl font-semibold tracking-tight tabular-nums ${TONE_TEXT_CLASS[errorRateTone(logsQuery.data?.summary.errorRate ?? 0, logsQuery.data?.summary.total ?? 0)]}`}
            >
              {logsQuery.data ? formatPercent(logsQuery.data.summary.errorRate) : '—'}
            </p>
          </div>
          <div className="bg-surface px-4 py-3 rounded-xl border border-outline-variant min-w-0">
            <p className="text-xs text-secondary mb-1">Avg latency</p>
            <p className="text-xl font-semibold text-on-surface tracking-tight tabular-nums">
              {logsQuery.data ? formatLatency(logsQuery.data.summary.avgLatency) : '—'}
            </p>
          </div>
        </div>
      </div>

      <form
        onSubmit={onApplyFilters}
        className="bg-surface-container rounded-2xl p-3 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-[auto_auto_auto_1fr_auto] gap-2 border border-outline-variant/5"
      >
        <div className="flex items-center bg-surface-container-highest rounded-lg px-3 py-2 gap-2 text-xs font-medium border border-outline-variant/20">
          <span className="text-secondary">Method</span>
          <select
            aria-label="Method"
            value={draft.method}
            onChange={(e) => setAndApply({ method: e.target.value as DraftFilters['method'] })}
            className="bg-transparent border-none py-0 pl-0 pr-1 text-on-surface focus:ring-0 text-xs font-medium cursor-pointer outline-none"
          >
            <option value="">All</option>
            <option value="GET">GET</option>
            <option value="POST">POST</option>
            <option value="PUT">PUT</option>
            <option value="PATCH">PATCH</option>
            <option value="DELETE">DELETE</option>
            <option value="OPTIONS">OPTIONS</option>
          </select>
        </div>

        <div className="flex items-center bg-surface-container-highest rounded-lg px-3 py-2 gap-2 text-xs font-medium border border-outline-variant/20">
          <span className="text-secondary">Status</span>
          <select
            aria-label="Status"
            value={draft.statusClass}
            onChange={(e) => setAndApply({ statusClass: e.target.value as DraftFilters['statusClass'] })}
            className="bg-transparent border-none py-0 pl-0 pr-1 text-on-surface focus:ring-0 text-xs font-medium cursor-pointer outline-none"
          >
            <option value="">Any</option>
            <option value="2xx">2xx</option>
            <option value="3xx">3xx</option>
            <option value="4xx">4xx</option>
            <option value="5xx">5xx</option>
          </select>
        </div>

        <div className="flex items-center bg-surface-container-highest rounded-lg px-3 py-2 gap-2 text-xs font-medium border border-outline-variant/20 min-w-0">
          <span className="text-secondary">Endpoint</span>
          <input
            aria-label="Endpoint"
            value={draft.endpoint}
            onChange={(e) => setDraft((prev) => ({ ...prev, endpoint: e.target.value }))}
            placeholder="e.g. /api/users"
            className="bg-transparent border-none p-0 text-on-surface placeholder:text-muted focus:ring-0 text-xs font-medium font-mono outline-none w-full"
          />
        </div>

        <div className="flex items-center bg-surface-container-lowest rounded-lg px-3 py-2 border border-outline-variant/20 min-w-0 xl:col-span-1">
          <Search className="text-secondary w-4 h-4 mr-2" />
          <input
            aria-label="Search logs"
            value={draft.search}
            onChange={(e) => setDraft((prev) => ({ ...prev, search: e.target.value }))}
            type="text"
            className="bg-transparent border-none p-0 text-xs w-full focus:ring-0 text-on-surface outline-none placeholder:text-muted"
            placeholder="Search endpoint, IP, user-agent"
          />
        </div>

        <button type="submit" className="bg-primary text-on-primary font-bold px-4 py-2 rounded-lg text-xs transition-all w-full sm:w-auto">
          Apply filters
        </button>
      </form>

      <div className="bg-surface rounded-lg border border-outline-variant overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse sm:min-w-195 lg:min-w-225">
            <thead>
              <tr className="border-b border-outline-variant">
                {['Time', 'Status', 'Method', 'Path', 'Duration', 'Action'].map((header) => (
                  <th
                    key={header}
                    scope="col"
                    className={`px-3 sm:px-4 py-2.5 text-xs font-medium text-secondary ${header === 'Action' || header === 'Duration' ? 'text-right' : ''} ${header === 'Method' || header === 'Action' ? 'hidden sm:table-cell' : ''}`}
                  >
                    {header === 'Action' ? <span className="sr-only">Details</span> : header}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-outline-variant">
              {logsQuery.isLoading ? (
                <tr>
                  <td className="px-6 py-8 text-sm text-secondary" colSpan={6}>
                    Loading logs...
                  </td>
                </tr>
              ) : logsQuery.isError ? (
                <tr>
                  <td className="px-6 py-8 text-sm text-error" colSpan={6}>
                    Failed to load logs.
                  </td>
                </tr>
              ) : logs.length === 0 ? (
                <tr>
                  <td className="px-6 py-8 text-sm text-secondary" colSpan={6}>
                    No logs found for the current filters.
                  </td>
                </tr>
              ) : (
                logs.map((log) => (
                  <LogRow
                    key={log.reqId}
                    log={log}
                    expanded={expandedId === log.reqId}
                    onToggle={() => setExpandedId((prev) => (prev === log.reqId ? null : log.reqId))}
                  />
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="bg-surface-container-low px-4 sm:px-6 py-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 border-t border-outline-variant/10">
          <p className="text-xs text-secondary">
            Showing {logs.length.toLocaleString()} of {total.toLocaleString()} {total === 1 ? 'log' : 'logs'}
          </p>
          <div className="flex gap-2 items-center">
            <button
              disabled={!canPrev}
              onClick={() => canPrev && setPage((prev) => prev - 1)}
              className="px-3 py-1.5 rounded-lg bg-surface-container-lowest border border-outline-variant/20 text-xs font-bold hover:bg-surface-container-high transition-colors disabled:opacity-40"
            >
              Previous
            </button>
            <span className="text-xs text-secondary">
              Page {page} / {totalPages}
            </span>
            <button
              disabled={!canNext}
              onClick={() => canNext && setPage((prev) => prev + 1)}
              className="px-3 py-1.5 rounded-lg bg-surface-container-lowest border border-outline-variant/20 text-xs font-bold hover:bg-surface-container-high transition-colors disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      </div>
    </PageContainer>
  );
}

function LogRow({ log, expanded, onToggle }: { log: LogItem; expanded: boolean; onToggle: () => void }) {
  const tone = statusTone(log.statusCode);
  return (
    <>
      <tr
        onClick={onToggle}
        className={`group cursor-pointer border-l-2 transition-colors hover:bg-surface-container ${
          tone === 'bad' ? 'border-l-error bg-error/5' : tone === 'warn' ? 'border-l-warning' : 'border-l-transparent'
        }`}
      >
        <td className="px-3 sm:px-4 py-2 font-mono text-xs text-muted tabular-nums whitespace-nowrap" title={formatDateTime(log.timestamp)}>
          <span className="sm:hidden">{formatTimeOfDay(log.timestamp)}</span>
          <span className="hidden sm:inline">{formatDateTime(log.timestamp)}</span>
        </td>
        <td className="px-3 sm:px-4 py-2">
          <StatusCode code={log.statusCode} />
        </td>
        <td className="hidden sm:table-cell px-4 py-2 font-mono text-xs text-on-surface-variant">{log.method}</td>
        <td className="px-3 sm:px-4 py-2 font-mono text-[13px] text-on-surface truncate max-w-0 sm:max-w-md w-full">
          <span className="sm:hidden mr-2 text-[11px] text-muted">{log.method}</span>
          {log.endpoint}
        </td>
        <td
          className={`px-3 sm:px-4 py-2 text-right font-mono text-xs tabular-nums whitespace-nowrap ${TONE_TEXT_CLASS[latencyTone(log.latencyMs)]}`}
        >
          {formatLatency(log.latencyMs)}
        </td>
        <td className="hidden sm:table-cell px-4 py-2 text-right text-xs">
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onToggle();
            }}
            aria-expanded={expanded}
            aria-label={`${expanded ? 'Hide' : 'Show'} details for ${log.method} ${log.endpoint}`}
            className="text-primary hover:underline"
          >
            {expanded ? 'Hide' : 'Details'}
          </button>
        </td>
      </tr>
      {expanded ? (
        <tr className="bg-surface-container-high/30">
          <td colSpan={6} className="px-3 sm:px-8 py-4 sm:py-6">
            <div className="bg-surface-container-lowest rounded-xl p-6 border border-outline-variant/20 font-mono text-xs leading-relaxed overflow-x-auto">
              <div className="flex justify-between items-start mb-4 border-b border-outline-variant/10 pb-4">
                <div className="flex gap-8">
                  <div className="flex flex-col gap-1">
                    <span className="text-xs text-muted font-bold">Request ID</span>
                    <span className="text-primary">{log.reqId}</span>
                  </div>
                  <div className="flex flex-col gap-1">
                    <span className="text-xs text-muted font-bold">Client (hashed IP)</span>
                    <span className="text-secondary">{log.ip}</span>
                  </div>
                </div>
                <button
                  onClick={(event) => {
                    event.stopPropagation();
                    const payload = JSON.stringify(log, null, 2);
                    navigator.clipboard.writeText(payload).catch(() => undefined);
                  }}
                  className="text-primary hover:text-primary flex items-center gap-1.5 transition-colors focus:outline-none"
                >
                  <Copy className="w-4 h-4" /> Copy JSON
                </button>
                <Link
                  href={ROUTES.dashboard.requestDetail(log.reqId)}
                  onClick={(event) => event.stopPropagation()}
                  className="text-secondary hover:text-primary transition-colors text-xs font-bold"
                >
                  View request
                </Link>
              </div>
              <pre className="text-secondary/90">{JSON.stringify(log, null, 2)}</pre>
            </div>
          </td>
        </tr>
      ) : null}
    </>
  );
}
