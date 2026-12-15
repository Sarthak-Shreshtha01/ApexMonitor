'use client';

import Link from 'next/link';
import { ArrowDownRight, ArrowUpRight, CircleSlash, Sparkles, type LucideIcon } from 'lucide-react';
import type { ChangeKind, EndpointChange } from '@/features/insights/model/changes';
import { formatCount, formatLatency, formatPercent } from '@/shared/format/metrics';
import { ROUTES } from '@/shared/routes/routes';

const TEXT: Record<ChangeKind, { label: string; icon: LucideIcon }> = {
  errors_up: { label: 'Error rate up', icon: ArrowUpRight },
  errors_down: { label: 'Error rate down', icon: ArrowDownRight },
  slower: { label: 'p95 slower', icon: ArrowUpRight },
  faster: { label: 'p95 faster', icon: ArrowDownRight },
  traffic_up: { label: 'Traffic up', icon: ArrowUpRight },
  traffic_down: { label: 'Traffic down', icon: ArrowDownRight },
  new: { label: 'New endpoint', icon: Sparkles },
  gone: { label: 'Stopped receiving traffic', icon: CircleSlash },
};

function values(c: EndpointChange): string {
  switch (c.kind) {
    case 'errors_up':
    case 'errors_down':
      return `${formatPercent(c.before)} → ${formatPercent(c.after)}`;
    case 'slower':
    case 'faster':
      return `${formatLatency(c.before)} → ${formatLatency(c.after)}`;
    default:
      return `${formatCount(c.before)} → ${formatCount(c.after)} req`;
  }
}

/** What moved against the previous window, regressions first, each linking to its endpoint. */
export function ChangesList({ changes, limit = 8, empty }: { changes: EndpointChange[]; limit?: number; empty: string }) {
  if (changes.length === 0) return <p className="text-sm text-secondary">{empty}</p>;
  return (
    <ul aria-label="Changes" className="divide-y divide-outline-variant">
      {changes.slice(0, limit).map((c) => {
        const { label, icon: Icon } = TEXT[c.kind];
        const tone = c.regression ? 'text-error' : c.kind === 'errors_down' || c.kind === 'faster' ? 'text-success' : 'text-secondary';
        return (
          <li key={`${c.kind} ${c.method} ${c.endpoint}`}>
            <Link
              href={ROUTES.dashboard.endpoint(c.method, c.endpoint)}
              className="flex items-center gap-3 py-2.5 hover:bg-surface-container"
            >
              <Icon className={`h-4 w-4 shrink-0 ${tone}`} aria-hidden />
              <div className="min-w-0 flex-1">
                <p className={`text-xs font-medium ${tone}`}>{label}</p>
                <p className="truncate font-mono text-[13px] text-on-surface">
                  <span className="text-muted">{c.method}</span> {c.endpoint}
                </p>
              </div>
              <span className="shrink-0 tabular-nums text-xs text-secondary">{values(c)}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
