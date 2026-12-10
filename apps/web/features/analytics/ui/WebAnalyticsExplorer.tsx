'use client';

import Link from 'next/link';
import { RefreshCcw } from 'lucide-react';
import { ROUTES } from '@/shared/routes/routes';
import { useProjectStore } from '@/features/projects/state/project.store';
import { useDashboardStore } from '@/features/dashboard/state/dashboard.store';
import { useRumAnalytics } from '@/features/analytics/hooks/useAnalytics';
import { GlobalPulseCards } from './GlobalPulseCards';
import { CoreWebVitals } from './CoreWebVitals';
import { TrafficChart } from './TrafficChart';
import { TopPagesTable } from './TopPagesTable';
import { DeviceStats } from './DeviceStats';
import { ReferrersMap } from './ReferrersMap';

export function WebAnalyticsExplorer() {
  const activeProjectId = useProjectStore((state) => state.activeProjectId);
  const timeframe = useDashboardStore((state) => state.timeframe);

  const analytics = useRumAnalytics(activeProjectId, timeframe);

  const overview = analytics.overview.data;
  const series = analytics.series.data ?? [];
  const paths = analytics.paths.data ?? [];
  const devices = analytics.devices.data ?? [];
  const geo = analytics.geo.data ?? [];
  const referrers = analytics.referrers.data ?? [];

  if (!activeProjectId) {
    return (
      <div className="bg-[#0A0A0A] text-white min-h-[calc(100vh-4rem)] p-4 sm:p-8 selection:bg-orange-500/30 font-sans">
        <div className="max-w-400 mx-auto">
          <div className="bg-[#131313] border border-[#242424] p-6 rounded-lg text-zinc-300">
            Select a project from the top bar to view Web Analytics.
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-[#0A0A0A] text-white min-h-[calc(100vh-4rem)] p-4 sm:p-8 selection:bg-orange-500/30 font-sans">
      <div className="max-w-400 mx-auto space-y-6 sm:space-y-8">
        <header className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div>
            <h1 className="text-3xl font-black tracking-tight text-white mb-1">Web Analytics (RUM)</h1>
            <p className="text-zinc-400 text-sm font-mono uppercase tracking-widest">Real-time user monitoring & experience metrics</p>
          </div>
          <button
            type="button"
            onClick={() => {
              analytics.overview.refetch();
              analytics.series.refetch();
              analytics.paths.refetch();
              analytics.devices.refetch();
              analytics.geo.refetch();
              analytics.referrers.refetch();
            }}
            className="inline-flex items-center gap-2 bg-[#131313] border border-[#242424] px-4 py-2 rounded-lg text-[11px] uppercase tracking-widest text-zinc-300 hover:text-white"
          >
            <RefreshCcw className="w-4 h-4" />
            Refresh
          </button>
        </header>

        {analytics.isLoading ? (
          <div className="bg-[#131313] border border-[#242424] p-4 rounded text-zinc-400 text-sm">Loading analytics...</div>
        ) : null}
        {analytics.isError ? (
          <div className="bg-red-500/10 border border-red-500/40 p-4 rounded text-red-300 text-sm">Failed to load analytics APIs.</div>
        ) : null}

        {overview && (overview.page_views ?? 0) === 0 ? (
          <section aria-labelledby="rum-setup-heading" className="bg-[#131313] border border-[#FF4500]/40 p-5 rounded-lg space-y-2">
            <h2 id="rum-setup-heading" className="text-sm font-bold text-white">
              Set up web analytics
            </h2>
            <p className="text-sm text-zinc-400">
              No page views in this timeframe. Create a browser key for this project, then add the
              <code className="mx-1 font-mono text-zinc-200">@apexmonitor/browser-sdk</code>
              snippet shown with it to your site.
            </p>
            <Link href={ROUTES.dashboard.keys} className="inline-block text-sm font-bold text-[#FF4500] hover:underline">
              Create a browser key
            </Link>
          </section>
        ) : null}

        <GlobalPulseCards
          pageViews={overview?.page_views ?? 0}
          uniqueVisitors={overview?.unique_visitors ?? 0}
          uniqueSessions={overview?.unique_sessions ?? 0}
        />

        <CoreWebVitals
          hasData={(overview?.page_views ?? 0) > 0}
          ttfbMs={overview?.avg_ttfb_ms ?? 0}
          fcpMs={overview?.avg_fcp_ms ?? 0}
          lcpMs={overview?.avg_lcp_ms ?? 0}
        />

        <TrafficChart points={series} timeframe={timeframe} />

        <section className="grid grid-cols-1 xl:grid-cols-3 gap-4 sm:gap-6">
          <TopPagesTable rows={paths} />
          <DeviceStats rows={devices} />
          <ReferrersMap referrers={referrers} geo={geo} />
        </section>
      </div>
    </div>
  );
}
