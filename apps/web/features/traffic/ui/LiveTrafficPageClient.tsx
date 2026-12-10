'use client';

import { RefreshCcw } from 'lucide-react';
import { LiveThroughputCard } from '@/features/traffic/ui/LiveThroughputCard';
import { TerminalStream } from '@/features/traffic/ui/TerminalStream';
import { AnomalySidebar } from '@/features/traffic/ui/AnomalySidebar';
import { useLiveTraffic } from '@/features/traffic/hooks/useLiveTraffic';
import { useActiveProject } from '@/features/projects/hooks/useActiveProject';

export function LiveTrafficPageClient() {
  const {
    timeframe,
    overviewQuery,
    logsQuery,
    insightsQuery,
    geoQuery,
    pulse,
    isSocketConnected,
    criticalLogs,
    criticalTotal,
    mergedInsights,
    geo,
  } = useLiveTraffic();

  const project = useActiveProject();
  const summary = overviewQuery.data?.summary;
  const series = overviewQuery.data?.series ?? [];

  return (
    <div className="flex min-h-[calc(100vh-3rem)] flex-col overflow-hidden rounded-lg border border-outline-variant bg-app">
      <header className="flex flex-col gap-3 px-3 py-3 sm:px-4 lg:px-6 sm:flex-row sm:items-center sm:justify-between w-full bg-app border-b border-outline-variant z-10">
        <div className="flex items-center gap-3 min-w-0 flex-wrap">
          <h1 className="text-lg font-bold text-white tracking-tight">Live Traffic</h1>
          <span className="text-sm text-secondary truncate">{project?.name ?? 'No project'}</span>
          <span className="text-xs text-secondary">· last {timeframe}</span>
        </div>

        <div className="flex items-center gap-3 sm:gap-4 self-start sm:self-auto">
          <span
            className={`flex items-center gap-2 text-[11px] font-mono ${isSocketConnected ? 'text-success' : 'text-secondary'}`}
            role="status"
            title={isSocketConnected ? 'Receiving live updates' : 'Live updates unavailable: refreshing every few seconds'}
          >
            <span className={`w-2 h-2 rounded-full ${isSocketConnected ? 'bg-success animate-pulse' : 'bg-secondary'}`} aria-hidden />
            {isSocketConnected ? 'Live' : 'Polling'}
          </span>
          <button
            className="text-secondary hover:text-primary transition-colors"
            onClick={() => {
              overviewQuery.refetch();
              logsQuery.refetch();
              insightsQuery.refetch();
            }}
            type="button"
            aria-label="Refresh traffic data"
          >
            <RefreshCcw className="w-4 h-4" />
          </button>
        </div>
      </header>

      <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
        <div className="flex-1 flex flex-col min-w-0 border-r border-outline-variant">
          <LiveThroughputCard summary={summary} series={series} liveRps={pulse?.rps} timeframe={timeframe} />
          <TerminalStream logs={criticalLogs} total={criticalTotal} timeframe={timeframe} isLoading={logsQuery.isLoading} />
        </div>

        <AnomalySidebar insights={mergedInsights} isLoading={insightsQuery.isLoading} geo={geo} isGeoLoading={geoQuery.isLoading} />
      </div>
    </div>
  );
}
