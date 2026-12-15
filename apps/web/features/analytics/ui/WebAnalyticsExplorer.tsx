'use client';

import { GeoAttribution } from '@/shared/ui/GeoAttribution';
import Link from 'next/link';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { keysService } from '@/features/keys/api/keys.service';
import { formatDateTime } from '@/shared/format/dates';
import { RefreshCcw } from 'lucide-react';
import { ROUTES } from '@/shared/routes/routes';
import { useProjectStore } from '@/features/projects/state/project.store';
import { useDashboardStore } from '@/features/dashboard/state/dashboard.store';
import { useRumAnalytics } from '@/features/analytics/hooks/useAnalytics';
import { useRumInsights } from '@/features/metrics/hooks/useExplorer';
import { Engagement } from './Engagement';
import { AudienceDetails } from './AudienceDetails';
import { SpeedInsights } from './SpeedInsights';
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
  const insights = useRumInsights();
  const [tab, setTab] = useState<'audience' | 'speed'>('audience');

  const overview = analytics.overview.data;
  // Whether setup is done decides what the empty state says.
  const rumKeys = useQuery({
    queryKey: ['rumKeys', activeProjectId],
    queryFn: () => keysService.listRum(activeProjectId!),
    enabled: !!activeProjectId,
  });
  const lastRumUse = (rumKeys.data ?? [])
    .map((k) => k.lastUsedAt)
    .filter((t): t is string => Boolean(t))
    .sort()
    .at(-1);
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
    insights.refetch();
  };

  if (!activeProjectId) {
    return (
      <PageContainer>
        <PageHeader title="Web analytics" />
        <Panel>
          <p className="text-sm text-secondary">Select a project to see its web analytics.</p>
        </Panel>
      </PageContainer>
    );
  }

  return (
    <PageContainer>
      <PageHeader
        title="Web analytics"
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

      {overview && (overview.page_views ?? 0) === 0 && rumKeys.isSuccess ? (
        rumKeys.data.length === 0 ? (
          <section aria-labelledby="rum-setup-heading" className="rounded-xl border border-primary/30 bg-primary/5 p-5 space-y-2">
            <h2 id="rum-setup-heading" className="text-sm font-semibold text-on-surface">
              Set up web analytics
            </h2>
            <p className="text-sm text-secondary">
              Create a browser key for this project, then add the
              <code className="mx-1 font-mono text-on-surface">@apexmonitor/browser-sdk</code>
              snippet shown with it to your site. Page views appear here within a minute.
            </p>
            <Link href={ROUTES.dashboard.keys} className={BUTTON.primary + ' mt-2'}>
              Create a browser key
            </Link>
          </section>
        ) : (
          // A key exists, so setup is done: the site just sent nothing in this timeframe.
          <section
            aria-labelledby="rum-quiet-heading"
            className="rounded-xl border border-outline-variant bg-surface-container-low p-5 space-y-2"
          >
            <h2 id="rum-quiet-heading" className="text-sm font-semibold text-on-surface">
              No page views in the last {timeframe}
            </h2>
            <p className="text-sm text-secondary">
              {lastRumUse
                ? `A browser key last sent data ${formatDateTime(lastRumUse)}. Pick a longer timeframe above, or check that the snippet is still on your site.`
                : 'This project has a browser key that has never sent data. Check that the snippet is on your site and its origin is allowed.'}
            </p>
            <Link href={ROUTES.dashboard.keys} className={BUTTON.secondary + ' mt-2'}>
              View browser keys
            </Link>
          </section>
        )
      ) : null}

      <div role="tablist" aria-label="Web analytics views" className="flex gap-1 border-b border-outline-variant">
        {(
          [
            ['audience', 'Audience'],
            ['speed', 'Speed Insights'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            id={`tab-${key}`}
            aria-selected={tab === key}
            aria-controls={`panel-${key}`}
            onClick={() => setTab(key)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${tab === key ? 'border-on-surface text-on-surface' : 'border-transparent text-secondary hover:text-on-surface'}`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'audience' ? (
        <div role="tabpanel" id="panel-audience" aria-labelledby="tab-audience" className="space-y-4">
          {insights.data ? <Engagement data={insights.data} timeframe={timeframe} /> : null}
          <TrafficChart points={series} timeframe={timeframe} />
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <TopPagesTable rows={paths} />
            <ReferrersMap referrers={referrers} />
            <DeviceStats rows={devices} />
            <Panel id="countries" title="Visitor map">
              <GeoIpLeafletMap data={geo} title="" />
              <GeoAttribution />
            </Panel>
          </div>
          {insights.data ? <AudienceDetails data={insights.data} timeframe={timeframe} /> : null}
        </div>
      ) : (
        <div role="tabpanel" id="panel-speed" aria-labelledby="tab-speed">
          {insights.isLoading ? <p className="text-sm text-secondary">Loading Speed Insights…</p> : null}
          {insights.isError ? (
            <p role="alert" className="text-sm text-error">
              Couldn&apos;t load Speed Insights. Try refreshing the page.
            </p>
          ) : null}
          {insights.data ? <SpeedInsights data={insights.data} timeframe={timeframe} /> : null}
        </div>
      )}
    </PageContainer>
  );
}
