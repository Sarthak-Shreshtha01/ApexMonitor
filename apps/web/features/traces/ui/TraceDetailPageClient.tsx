'use client';

import Link from 'next/link';
import { formatLatency } from '@/shared/format/metrics';
import { useQuery } from '@tanstack/react-query';
import { useProjectStore } from '@/features/projects/state/project.store';
import { tracesService } from '@/features/traces/api/traces.service';
import { ROUTES } from '@/shared/routes/routes';
import { regionLabel } from '@/shared/format/metrics';
import { formatDateTime } from '@/shared/format/dates';

interface TraceDetailPageClientProps {
  traceId: string;
}

export function TraceDetailPageClient({ traceId }: TraceDetailPageClientProps) {
  const activeProjectId = useProjectStore((state) => state.activeProjectId);

  const traceQuery = useQuery({
    queryKey: ['traceDetail', traceId, activeProjectId],
    queryFn: () => tracesService.detail(traceId, activeProjectId as string),
    enabled: Boolean(traceId && activeProjectId),
  });

  if (!activeProjectId) {
    return <div className="p-8 text-secondary">Select a project to view a trace.</div>;
  }

  if (traceQuery.isLoading) {
    return <div className="p-8 text-secondary">Loading request details...</div>;
  }

  if (traceQuery.isError || !traceQuery.data) {
    return (
      <div className="p-8">
        <div className="max-w-xl bg-surface-container-low border border-outline-variant/20 rounded-2xl p-6">
          <h1 className="text-2xl font-bold text-white mb-2">Request Not Found</h1>
          <p className="text-sm text-secondary mb-4">This trace is unavailable or does not belong to your project.</p>
          <Link href={ROUTES.dashboard.traces} className="text-primary text-sm font-bold hover:underline">
            Back to Traces
          </Link>
        </div>
      </div>
    );
  }

  const trace = traceQuery.data;
  const maxDuration = Math.max(...trace.spans.map((span) => span.startOffsetMs + span.durationMs), trace.latencyMs);

  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-5 sm:space-y-6">
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-[11px] uppercase tracking-widest text-secondary">Request Detail</p>
          <h1 className="text-2xl sm:text-3xl font-black text-white font-mono tracking-tight break-all">{trace.traceId}</h1>
          <p className="text-sm text-secondary mt-2">
            {trace.method} {trace.endpoint}
          </p>
        </div>
        <div className="text-left sm:text-right">
          <p className="text-3xl sm:text-4xl font-black text-primary font-mono">{formatLatency(trace.latencyMs)}</p>
          <p className="text-[10px] uppercase tracking-widest text-secondary">Total Duration</p>
        </div>
      </header>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 sm:gap-6">
        <section className="xl:col-span-8 bg-surface-container-lowest border border-outline-variant/15 rounded-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-outline-variant/10 text-xs text-secondary">
            Captured {formatDateTime(trace.timestamp)} • Region {regionLabel(trace.region)}
          </div>
          <div className="divide-y divide-outline-variant/10">
            {trace.spans.map((span) => {
              const left = (span.startOffsetMs / maxDuration) * 100;
              const width = (span.durationMs / maxDuration) * 100;

              return (
                <div key={span.spanId} className="grid grid-cols-1 md:grid-cols-[260px_1fr] min-h-14.5 items-stretch">
                  <div className="px-4 sm:px-5 py-3 border-b md:border-b-0 md:border-r border-outline-variant/10">
                    <p className="text-xs font-semibold text-white wrap-break-word">{span.name}</p>
                    <p className="text-[11px] font-mono text-secondary break-all">{span.service}</p>
                  </div>
                  <div className="relative px-4 sm:px-5 py-3 min-h-17.5 sm:min-h-14.5">
                    <div
                      className="h-3 rounded bg-primary/30 border border-primary/50"
                      style={{ marginLeft: `${Math.min(left, 70)}%`, width: `${Math.max(Math.min(width, 100 - Math.min(left, 70)), 6)}%` }}
                    />
                    <span
                      className="absolute top-0 text-[10px] font-mono text-secondary"
                      style={{ left: `calc(${Math.min(left, 70)}% + 0.75rem)` }}
                    >
                      {formatLatency(span.durationMs)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
          <p className="px-5 py-3 border-t border-outline-variant/10 text-[11px] text-secondary">
            Only the request itself is recorded. Breakdowns into database, cache or downstream calls need distributed tracing
            (OpenTelemetry), which isn&apos;t supported yet.
          </p>
        </section>

        <aside className="xl:col-span-4 bg-surface-container-lowest border border-outline-variant/15 rounded-2xl p-4 sm:p-5 space-y-5">
          <div>
            <h2 className="text-xs uppercase tracking-widest text-secondary mb-2">Metadata</h2>
            <div className="space-y-2 text-xs">
              <p>
                <span className="text-secondary">Status:</span>{' '}
                <span
                  className={`font-semibold ${trace.statusCode >= 500 ? 'text-error' : trace.statusCode >= 400 ? 'text-tertiary' : 'text-white'}`}
                >
                  {trace.statusCode}
                </span>
              </p>
              <p>
                <span className="text-secondary">SDK:</span> <span className="text-white font-semibold">{trace.sdkVersion}</span>
              </p>
              <p>
                <span className="text-secondary">User Agent:</span>{' '}
                <span className="text-white font-mono break-all">{trace.userAgent || 'unknown'}</span>
              </p>
            </div>
          </div>
          <div>
            <h2 className="text-xs uppercase tracking-widest text-secondary mb-2">Tags</h2>
            <div className="flex flex-wrap gap-2">
              {trace.tags.length === 0 ? (
                <span className="text-xs text-secondary">No tags</span>
              ) : (
                trace.tags.map((tag) => (
                  <span
                    key={tag}
                    className="px-2 py-1 text-[10px] rounded bg-surface-container border border-outline-variant/20 text-secondary"
                  >
                    {tag}
                  </span>
                ))
              )}
            </div>
          </div>
          <Link href={ROUTES.dashboard.traces} className="inline-block text-xs font-bold text-primary hover:underline">
            Back to Trace Explorer
          </Link>
        </aside>
      </div>
    </div>
  );
}
