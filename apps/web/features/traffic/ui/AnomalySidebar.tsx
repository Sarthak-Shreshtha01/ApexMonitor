import Link from 'next/link';
import { AlertTriangle, ShieldAlert } from 'lucide-react';
import type { InsightItem } from '../api/insights.service';
import type { RumGeoRow } from '@/features/analytics/api/analytics.service';
import { GeoIpLeafletMap } from '@/shared/ui/GeoIpLeafletMap';
import { formatDateTime } from '@/shared/format/dates';
import { Panel } from '@/shared/ui/Page';
import { ROUTES } from '@/shared/routes/routes';

interface Props {
  insights: InsightItem[];
  isLoading: boolean;
  geo: RumGeoRow[];
  isGeoLoading: boolean;
}

export function AnomalySidebar({ insights, isLoading, geo, isGeoLoading }: Props) {
  return (
    <div className="space-y-4 min-w-0">
      <Panel
        id="anomalies"
        title="Anomalies"
        description="p99 latency against its 30-minute baseline"
        actions={
          <Link href={ROUTES.dashboard.insights} className="text-xs font-medium text-primary hover:underline">
            View all
          </Link>
        }
      >
        {isLoading ? <p className="text-sm text-secondary">Loading anomalies…</p> : null}
        {!isLoading && insights.length === 0 ? <p className="text-sm text-secondary">No anomalies detected for this project yet.</p> : null}
        <ul className="space-y-3">
          {insights.slice(0, 5).map((insight) => {
            const critical = insight.severity === 'critical';
            const Icon = critical ? ShieldAlert : AlertTriangle;
            return (
              <li key={`${insight.id}-${insight.createdAt}`} className="rounded-lg border border-outline-variant bg-surface-container p-3">
                <p className={`flex items-center gap-2 text-sm font-medium capitalize ${critical ? 'text-error' : 'text-warning'}`}>
                  <Icon className="w-4 h-4" aria-hidden="true" />
                  {insight.type.replaceAll('_', ' ')}
                </p>
                <p className="mt-1 text-sm text-on-surface-variant wrap-break-word">{insight.message}</p>
                <p className="mt-1 text-xs text-muted">
                  {formatDateTime(insight.createdAt)}
                  {insight.endpoint ? ` · ${insight.endpoint}` : ''}
                </p>
              </li>
            );
          })}
        </ul>
      </Panel>

      <Panel id="visitors-by-country" title="Website visitors by country" description="From the browser SDK">
        <GeoIpLeafletMap data={geo} loading={isGeoLoading} compact title="" />
      </Panel>
    </div>
  );
}
