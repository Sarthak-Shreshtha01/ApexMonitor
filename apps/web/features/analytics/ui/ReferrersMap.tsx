import { Globe, Share2, Zap, Link as LinkIcon } from 'lucide-react';
import { Panel } from '@/shared/ui/Page';

type ReferrerRow = { referrer_source: string; page_views: number };

const kind = (source: string): { label: string; Icon: typeof Globe } => {
  const s = source.toLowerCase();
  if (s === 'direct') return { label: 'Direct', Icon: Zap };
  if (s.includes('google') || s.includes('bing') || s.includes('duckduckgo')) return { label: 'Search', Icon: Globe };
  if (s === 't.co' || ['twitter', 'x.com', 'facebook', 'linkedin', 'reddit'].some((n) => s.includes(n)))
    return { label: 'Social', Icon: Share2 };
  return { label: 'Referral', Icon: LinkIcon };
};

export function ReferrersMap({ referrers }: { referrers: ReferrerRow[] }) {
  const total = Math.max(
    referrers.reduce((sum, r) => sum + r.page_views, 0),
    1,
  );
  return (
    <Panel id="referrers" title="Top Referrers" description="Where visitors came from">
      {referrers.length === 0 ? <p className="py-6 text-center text-sm text-secondary">No referrer data yet.</p> : null}
      <ul className="divide-y divide-outline-variant">
        {referrers.map((ref) => {
          const { label, Icon } = kind(ref.referrer_source);
          return (
            <li key={ref.referrer_source} className="flex items-center justify-between gap-3 py-2.5">
              <span className="flex items-center gap-3 min-w-0">
                <span className="grid place-items-center w-8 h-8 shrink-0 rounded-lg bg-surface-container-high border border-outline-variant">
                  <Icon className="w-4 h-4 text-secondary" aria-hidden="true" />
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-sm text-on-surface">{ref.referrer_source}</span>
                  <span className="block text-xs text-secondary">{label}</span>
                </span>
              </span>
              <span className="text-sm text-on-surface tabular-nums">
                {ref.page_views.toLocaleString('en')}
                <span className="ml-2 text-xs text-secondary">{Math.round((ref.page_views / total) * 100)}%</span>
              </span>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}
