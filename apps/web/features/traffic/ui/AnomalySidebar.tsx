import { AlertTriangle, ShieldAlert, Sparkles } from 'lucide-react';
import type { InsightItem } from '../api/insights.service';
import type { RumGeoRow } from '@/features/analytics/api/analytics.service';
import { GeoIpLeafletMap } from '@/shared/ui/GeoIpLeafletMap';
import { formatDateTime } from '@/shared/format/dates';

interface AnomalySidebarProps {
  insights: InsightItem[];
  isLoading: boolean;
  isSocketConnected: boolean;
  geo: RumGeoRow[];
  isGeoLoading: boolean;
}

export function AnomalySidebar({ insights, isLoading, isSocketConnected, geo, isGeoLoading }: AnomalySidebarProps) {
  return (
    <aside className="w-full lg:w-80 xl:w-96 flex flex-col bg-surface-container border-t lg:border-t-0 lg:border-l border-outline-variant">
      <div className="p-3 sm:p-4 border-b border-outline-variant flex items-center justify-between gap-3">
        <span className="text-[10px] font-bold text-white uppercase tracking-widest flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-primary" />
          Anomaly Detection
        </span>
        <span className="text-[8px] text-secondary">p99 vs 30-min baseline</span>
      </div>

      <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-4 custom-scrollbar">
        {isLoading ? <div className="text-secondary text-xs">Loading anomaly feed...</div> : null}

        {!isLoading && insights.length === 0 ? (
          <div className="bg-app border border-outline-variant p-3 rounded-sm text-[10px] text-secondary wrap-break-word">
            No anomalies detected for this project yet.
          </div>
        ) : null}

        {insights.map((insight) => {
          const tone =
            insight.severity === 'critical'
              ? 'text-primary'
              : insight.severity === 'warning'
                ? 'text-tertiary'
                : 'text-secondary';

          return (
            <div key={`${insight.id}-${insight.createdAt}`} className="bg-app border border-outline-variant p-3 rounded-sm space-y-2 wrap-break-word">
              <div className={`flex items-center gap-2 ${tone}`}>
                {insight.severity === 'critical' ? (
                  <ShieldAlert className="w-4 h-4" />
                ) : (
                  <AlertTriangle className="w-4 h-4" />
                )}
                <span className="text-[10px] font-bold uppercase tracking-tight">{insight.type.replaceAll('_', ' ')}</span>
              </div>
              <p className="text-[10px] text-secondary leading-relaxed font-mono wrap-break-word">{insight.message}</p>
              <div className="text-[9px] font-mono text-muted">
                {formatDateTime(insight.createdAt)} {insight.endpoint ? `· ${insight.endpoint}` : ''}
              </div>
            </div>
          );
        })}

        <div className="pt-4 border-t border-outline-variant">
          <GeoIpLeafletMap data={geo} loading={isGeoLoading} compact title="Geographic Load Map" />
        </div>
      </div>

      <div className="p-4 bg-app border-t border-outline-variant">
        <div className="text-[9px] font-mono text-muted">
          WebSocket: {isSocketConnected ? 'CONNECTED' : 'DISCONNECTED'}
        </div>
      </div>
    </aside>
  );
}
