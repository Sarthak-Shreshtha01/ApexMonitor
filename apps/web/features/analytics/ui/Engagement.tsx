'use client';

import type { RumInsights } from '@/features/metrics/api/explorer.service';
import { compareTo } from '@/shared/format/compare';
import { formatCount, formatDuration, formatPercent } from '@/shared/format/metrics';
import { TONE_TEXT_CLASS } from '@/shared/format/severity';
import { Panel, StatCard, type Tone } from '@/shared/ui/Page';

function Delta({ text, tone }: { text: string; tone: Tone }) {
  return text ? <span className={TONE_TEXT_CLASS[tone]}>{text} vs previous</span> : null;
}

/** Visitors, sessions, bounce rate and session length, against the window before when it is retained. */
export function Engagement({ data, timeframe }: { data: RumInsights; timeframe: string }) {
  const e = data.engagement;
  // Nothing to compare against when the window before had no traffic (or is past retention).
  const p = data.previous && data.previous.pageViews > 0 ? data.previous : null;
  const none = { text: '', tone: 'neutral' as Tone };
  const totalOs = data.os.reduce((n, o) => n + o.views, 0);
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <StatCard label="Visitors" value={formatCount(e.visitors)} hint={<Delta {...(p ? compareTo(e.visitors, p.visitors) : none)} />} />
        <StatCard
          label="Page views"
          value={formatCount(e.pageViews)}
          hint={<Delta {...(p ? compareTo(e.pageViews, p.pageViews) : none)} />}
        />
        <StatCard label="Sessions" value={formatCount(e.sessions)} hint={<Delta {...(p ? compareTo(e.sessions, p.sessions) : none)} />} />
        <StatCard
          label="Bounce rate"
          value={formatPercent(e.bounceRate)}
          hint={p ? <Delta {...compareTo(e.bounceRate, p.bounceRate, { higherIsWorse: true, points: true })} /> : 'one-page sessions'}
        />
        <StatCard
          label="Pages / session"
          value={e.pagesPerSession.toFixed(2)}
          hint={<Delta {...(p ? compareTo(e.pagesPerSession, p.pagesPerSession) : none)} />}
        />
        <StatCard
          label="Session length"
          value={formatDuration(e.medianSessionSeconds)}
          hint={p ? <Delta {...compareTo(e.medianSessionSeconds, p.medianSessionSeconds)} /> : 'median'}
        />
      </div>
      {!data.previous ? (
        <p className="text-xs text-secondary">
          No comparison for {timeframe}: the window before is older than the {data.rawRetentionDays} days page loads are kept.
        </p>
      ) : null}
      <Panel id="os" title="Operating systems" description="Share of page views.">
        {data.os.length === 0 ? (
          <p className="text-sm text-secondary">No page views.</p>
        ) : (
          <ul aria-label="Operating systems" className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
            {data.os.map((o) => (
              <li key={o.os}>
                <div className="flex justify-between text-sm">
                  <span className="text-on-surface">{o.os}</span>
                  <span className="tabular-nums text-secondary">
                    {formatCount(o.views)} · {formatPercent(Number(((o.views / Math.max(totalOs, 1)) * 100).toFixed(1)))}
                  </span>
                </div>
                <div className="mt-1 h-1.5 rounded-full bg-surface-container-high">
                  <div className="h-1.5 rounded-full bg-primary" style={{ width: `${(o.views / Math.max(totalOs, 1)) * 100}%` }} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}
