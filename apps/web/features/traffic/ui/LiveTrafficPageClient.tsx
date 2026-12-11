'use client';

import { RefreshCcw } from 'lucide-react';
import { LiveThroughputCard } from '@/features/traffic/ui/LiveThroughputCard';
import { TerminalStream } from '@/features/traffic/ui/TerminalStream';
import { AnomalySidebar } from '@/features/traffic/ui/AnomalySidebar';
import { useLiveTraffic } from '@/features/traffic/hooks/useLiveTraffic';
import { useActiveProject } from '@/features/projects/hooks/useActiveProject';
import { BUTTON, PageContainer, PageHeader } from '@/shared/ui/Page';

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
    <PageContainer>
      <PageHeader
        title="Live Traffic"
        description={`${project?.name ?? 'No project'} · last ${timeframe}`}
        actions={
          <>
            <span
              role="status"
              title={isSocketConnected ? 'Receiving live updates' : 'Live updates unavailable: refreshing every few seconds'}
              className={`inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm ${
                isSocketConnected ? 'border-success/30 bg-success/10 text-success' : 'border-outline text-secondary'
              }`}
            >
              <span className={`w-2 h-2 rounded-full ${isSocketConnected ? 'bg-success animate-pulse' : 'bg-secondary'}`} aria-hidden />
              {isSocketConnected ? 'Live' : 'Polling'}
            </span>
            <button
              className={BUTTON.secondary}
              onClick={() => {
                overviewQuery.refetch();
                logsQuery.refetch();
                insightsQuery.refetch();
              }}
              type="button"
              aria-label="Refresh traffic data"
            >
              <RefreshCcw className="w-4 h-4" aria-hidden="true" />
            </button>
          </>
        }
      />

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_360px] gap-4 items-start">
        <div className="space-y-4 min-w-0">
          <LiveThroughputCard summary={summary} series={series} liveRps={pulse?.rps} timeframe={timeframe} />
          <TerminalStream logs={criticalLogs} total={criticalTotal} timeframe={timeframe} isLoading={logsQuery.isLoading} />
        </div>
        <AnomalySidebar insights={mergedInsights} isLoading={insightsQuery.isLoading} geo={geo} isGeoLoading={geoQuery.isLoading} />
      </div>
    </PageContainer>
  );
}
