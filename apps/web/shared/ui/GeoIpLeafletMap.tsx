import dynamic from 'next/dynamic';

export type GeoMetricRow = {
  country_code: string;
  region_code: string;
  page_views: number;
  avg_lcp_ms?: number;
};

type GeoIpLeafletMapProps = {
  data: GeoMetricRow[];
  loading?: boolean;
  compact?: boolean;
  title?: string;
};

/**
 * Map tiles come from a provider the operator chooses (`NEXT_PUBLIC_MAP_TILE_URL`, a Leaflet URL
 * template such as `https://tile.example.com/{z}/{x}/{y}.png`). Without one the dashboard shows a
 * ranked country list instead: no third-party requests from viewers' browsers, nothing to break.
 */
const TILE_URL = process.env.NEXT_PUBLIC_MAP_TILE_URL?.trim() || null;
const TILE_ATTRIBUTION = process.env.NEXT_PUBLIC_MAP_TILE_ATTRIBUTION?.trim() || undefined;

const GeoIpLeafletMapClient = dynamic(() => import('./GeoIpLeafletMapClient').then((module) => module.GeoIpLeafletMapClient), {
  ssr: false,
  loading: () => (
    <div className="h-44 sm:h-52 w-full rounded border border-outline-variant bg-surface grid place-items-center text-[10px] font-mono text-secondary">
      Loading map…
    </div>
  ),
});

export function GeoIpLeafletMap(props: GeoIpLeafletMapProps) {
  if (TILE_URL) return <GeoIpLeafletMapClient {...props} tileUrl={TILE_URL} tileAttribution={TILE_ATTRIBUTION} />;
  return <CountryBreakdown {...props} />;
}

const countryNames = typeof Intl.DisplayNames === 'function' ? new Intl.DisplayNames(['en'], { type: 'region' }) : null;

/** `IN` → `India`; unknown or `XX` codes → `Unknown`. */
export function countryName(code: string): string {
  const upper = (code ?? '').toUpperCase();
  if (!/^[A-Z]{2}$/.test(upper) || upper === 'XX') return 'Unknown';
  try {
    return countryNames?.of(upper) ?? upper;
  } catch {
    return upper;
  }
}

/** Page views per country, largest first (regions of one country are added together). */
export function viewsByCountry(data: GeoMetricRow[]): Array<{ code: string; name: string; views: number }> {
  const totals = new Map<string, number>();
  for (const row of data) {
    const code = (row.country_code ?? '').toUpperCase() || 'XX';
    totals.set(code, (totals.get(code) ?? 0) + (Number(row.page_views) || 0));
  }
  return [...totals.entries()].map(([code, views]) => ({ code, name: countryName(code), views })).sort((a, b) => b.views - a.views);
}

function CountryBreakdown({ data, loading = false, compact = false, title = 'Page views by country' }: GeoIpLeafletMapProps) {
  const rows = viewsByCountry(data).slice(0, compact ? 5 : 8);
  const total = rows.reduce((sum, row) => sum + row.views, 0);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        {title ? <p className="text-sm font-medium text-on-surface-variant">{title}</p> : null}
        <span className="text-[10px] font-mono text-secondary">{loading ? 'Loading…' : `${viewsByCountry(data).length} countries`}</span>
      </div>
      {loading ? null : rows.length === 0 ? (
        <p className="text-xs text-secondary">No page views with a known country yet.</p>
      ) : (
        <ul className="space-y-2">
          {rows.map((row) => {
            const share = total > 0 ? (row.views / total) * 100 : 0;
            return (
              <li key={row.code}>
                <div className="flex justify-between text-xs">
                  <span className="text-on-surface">{row.name}</span>
                  <span className="font-mono text-secondary">
                    {row.views.toLocaleString('en-US')} · {Math.round(share)}%
                  </span>
                </div>
                <div className="mt-1 h-1 rounded bg-white/10" aria-hidden>
                  <div className="h-1 rounded bg-primary" style={{ width: `${Math.max(2, share)}%` }} />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
