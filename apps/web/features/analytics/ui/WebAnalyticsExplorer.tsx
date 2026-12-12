'use client';

import { GeoAttribution } from '@/shared/ui/GeoAttribution';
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
import { GeoIpLeafletMap } from '@/shared/ui/GeoIpLeafletMap';
import { BUTTON, PageContainer, PageHeader, Panel } from '@/shared/ui/Page';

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

  const refreshAll = () => {
    analytics.overview.refetch();
    analytics.series.refetch();
    analytics.paths.refetch();
    analytics.devices.refetch();
    analytics.geo.refetch();
    analytics.referrers.refetch();
  };

  if (!activeProjectId) {
    return (
      <PageContainer>
        <PageHeader title="Web Analytics" />
        <Panel>
          <p className="text-sm text-secondary">Select a project to see its web analytics.</p>
        </Panel>
      </PageContainer>
    );
  }

  return (
    <PageContainer>
      <PageHeader
        title="Web Analytics"
        description="Page views and Core Web Vitals from real visitors, collected by the browser SDK."
        actions={
          <button type="button" onClick={refreshAll} className={BUTTON.secondary}>
            <RefreshCcw className="w-4 h-4" aria-hidden="true" />
            Refresh
          </button>
        }
      />

      {analytics.isLoading ? <p className="text-sm text-secondary">Loading analytics…</p> : null}
      {analytics.isError ? (
        <div role="alert" className="rounded-xl border border-error/30 bg-error/10 p-4 text-sm text-error">
          Couldn&apos;t load web analytics. Check your connection and refresh.
        </div>
      ) : null}

      {overview && (overview.page_views ?? 0) === 0 ? (
        <section aria-labelledby="rum-setup-heading" className="rounded-xl border border-primary/30 bg-primary/5 p-5 space-y-2">
          <h2 id="rum-setup-heading" className="text-sm font-semibold text-on-surface">
            Set up web analytics
          </h2>
          <p className="text-sm text-secondary">
            No page views in this timeframe. Create a browser key for this project, then add the
            <code className="mx-1 font-mono text-on-surface">@apexmonitor/browser-sdk</code>
            snippet shown with it to your site.
          </p>
          <Link href={ROUTES.dashboard.keys} className={BUTTON.primary + ' mt-2'}>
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

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <TopPagesTable rows={paths} />
        <ReferrersMap referrers={referrers} />
        <DeviceStats rows={devices} />
        <Panel id="countries" title="Page views by country">
          <GeoIpLeafletMap data={geo} title="" />
          <GeoAttribution />
        </Panel>
      </div>
    </PageContainer>
  );
}
