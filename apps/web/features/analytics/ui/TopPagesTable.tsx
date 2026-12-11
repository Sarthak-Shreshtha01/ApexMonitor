import { Panel } from '@/shared/ui/Page';
import { grade } from './CoreWebVitals';

const compact = (value: number) => Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(value);
const LCP_TEXT = { Good: 'text-success', 'Needs improvement': 'text-warning', Poor: 'text-error' } as const;

export function TopPagesTable({ rows }: { rows: { path: string; page_views: number; avg_lcp_ms: number }[] }) {
  return (
    <Panel id="top-pages" title="Top Pages" bodyClassName="px-5 pb-4 pt-2 overflow-x-auto">
      {rows.length === 0 ? (
        <p className="py-8 text-center text-sm text-secondary">No page views in this timeframe.</p>
      ) : (
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="text-xs text-secondary">
              <th className="py-2 font-medium">Path</th>
              <th className="py-2 font-medium text-right">Views</th>
              <th className="py-2 font-medium text-right">Avg LCP</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-outline-variant">
            {rows.map((page) => (
              <tr key={page.path}>
                <td className="py-2 pr-3 font-mono text-[13px] text-on-surface break-all">{page.path}</td>
                <td className="py-2 text-right text-on-surface tabular-nums">{compact(page.page_views)}</td>
                <td className={`py-2 pl-3 text-right tabular-nums ${LCP_TEXT[grade('lcp', page.avg_lcp_ms)]}`}>
                  {(page.avg_lcp_ms / 1000).toFixed(2)}s
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Panel>
  );
}
