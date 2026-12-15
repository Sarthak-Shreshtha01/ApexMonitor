'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Sparkles } from 'lucide-react';
import { useProjectStore } from '@/features/projects/state/project.store';
import { analysisService, type BreakdownRow, type Dimension, type Finding } from '@/features/analysis/api/analysis.service';
import { analysisUrl, lastHour } from '@/features/analysis/model/links';
import { apiErrorMessage } from '@/shared/api/errors';
import { formatDateTime } from '@/shared/format/dates';
import { formatCount, formatLatency } from '@/shared/format/metrics';
import { TONE_TEXT_CLASS } from '@/shared/format/severity';
import { ROUTES } from '@/shared/routes/routes';
import { Badge, BUTTON, INPUT, LABEL, PageContainer, PageHeader, Panel, StatCard, type Tone } from '@/shared/ui/Page';

const DIMENSION_TABS: { key: Dimension; label: string }[] = [
  { key: 'endpoint', label: 'Endpoints' },
  { key: 'status', label: 'Status codes' },
  { key: 'region', label: 'Countries' },
  { key: 'sdkVersion', label: 'SDK versions' },
  { key: 'tag', label: 'Tags' },
  { key: 'client', label: 'Clients' },
  { key: 'userAgent', label: 'User agents' },
];

const KIND: Record<Finding['kind'], { label: string; tone: Tone }> = {
  concentrated: { label: 'Concentrated', tone: 'bad' },
  new: { label: 'New', tone: 'warn' },
  error_rate_up: { label: 'More errors', tone: 'bad' },
  slower: { label: 'Slower', tone: 'warn' },
  traffic_surge: { label: 'Traffic surge', tone: 'info' },
  dominant_client: { label: 'One client', tone: 'warn' },
};

const PRESETS = [
  { label: 'Last hour', minutes: 60 },
  { label: 'Last 3 hours', minutes: 180 },
  { label: 'Last 6 hours', minutes: 360 },
  { label: 'Last 24 hours', minutes: 1440 },
];

const rate = (requests: number, errors: number) => (requests > 0 ? (errors / requests) * 100 : 0);
const pct = (n: number) => `${n.toFixed(n >= 10 ? 0 : 1)}%`;
/** `<input type="datetime-local">` speaks local time without a zone. */
const toLocalInput = (iso: string) => {
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

function change(now: number, before: number, opts: { higherIsWorse?: boolean; unit?: 'pts' | 'x' } = {}): { text: string; tone: Tone } {
  const worse = opts.higherIsWorse ?? true;
  if (opts.unit === 'pts') {
    const d = now - before;
    if (Math.abs(d) < 0.5) return { text: 'about the same', tone: 'neutral' };
    return { text: `${d > 0 ? '+' : '−'}${Math.abs(d).toFixed(1)} pts vs before`, tone: d > 0 === worse ? 'bad' : 'good' };
  }
  if (before <= 0) return { text: now > 0 ? 'none before' : '', tone: 'neutral' };
  const r = now / before;
  if (r > 0.9 && r < 1.1) return { text: 'about the same', tone: 'neutral' };
  return { text: `${r.toFixed(r >= 10 ? 0 : 1)}× before`, tone: r > 1 === worse ? (Math.abs(r - 1) >= 0.5 ? 'bad' : 'warn') : 'good' };
}

function FindingItem({ f }: { f: Finding }) {
  const kind = KIND[f.kind];
  const [method, ...rest] = f.value.split(' ');
  const endpointHref = f.dimension === 'endpoint' && rest.length ? ROUTES.dashboard.endpoint(method, rest.join(' ')) : null;
  return (
    <li className="py-3">
      <div className="flex items-start gap-3">
        <div className="w-12 shrink-0 pt-0.5" aria-label={`Likelihood ${f.score} of 100`}>
          <div className="h-1.5 rounded-full bg-surface-container-high">
            <div
              className={`h-1.5 rounded-full ${f.score >= 60 ? 'bg-error' : f.score >= 45 ? 'bg-warning' : 'bg-primary'}`}
              style={{ width: `${f.score}%` }}
            />
          </div>
          <p className="mt-1 text-[10px] tabular-nums text-muted">{f.score}</p>
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={kind.tone}>{kind.label}</Badge>
            <p className="text-sm text-on-surface">{f.text}</p>
          </div>
          <p className="mt-1 text-[11px] text-secondary">
            Now {formatCount(f.evidence.incident.requests)} req, {pct(rate(f.evidence.incident.requests, f.evidence.incident.errors))}{' '}
            failed
            {f.evidence.incident.p95 !== null ? `, p95 ${formatLatency(f.evidence.incident.p95)}` : ''} · before{' '}
            {formatCount(f.evidence.baseline.requests)} req, {pct(rate(f.evidence.baseline.requests, f.evidence.baseline.errors))} failed
            {f.evidence.baseline.p95 !== null ? `, p95 ${formatLatency(f.evidence.baseline.p95)}` : ''}
            {endpointHref ? (
              <>
                {' · '}
                <Link href={endpointHref} className="text-primary underline underline-offset-2">
                  Endpoint details
                </Link>
              </>
            ) : null}
          </p>
        </div>
      </div>
    </li>
  );
}

function BreakdownTable({ rows, dimension, incidentErrors }: { rows: BreakdownRow[]; dimension: Dimension; incidentErrors: number }) {
  if (rows.length === 0) return <p className="text-sm text-secondary">Nothing recorded.</p>;
  const mono = dimension === 'endpoint' || dimension === 'client' || dimension === 'userAgent';
  return (
    <div className="relative overflow-x-auto">
      <table className="w-full text-left text-sm" aria-label={`Breakdown by ${dimension}`}>
        <thead className="text-xs text-secondary">
          <tr className="border-b border-outline-variant">
            <th scope="col" className="py-2 pr-3 font-medium">
              Value
            </th>
            <th scope="col" className="py-2 px-3 text-right font-medium">
              Requests
            </th>
            <th scope="col" className="py-2 px-3 text-right font-medium">
              Failed
            </th>
            <th scope="col" className="py-2 px-3 text-right font-medium">
              Share of failures
            </th>
            <th scope="col" className="py-2 pl-3 text-right font-medium">
              p95
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const now = rate(r.incident.requests, r.incident.errors);
            const before = rate(r.baseline.requests, r.baseline.errors);
            return (
              <tr key={r.value} className="border-b border-outline-variant/60 last:border-0">
                <td className={`max-w-[22rem] truncate py-2 pr-3 ${mono ? 'font-mono text-[13px]' : ''}`} title={r.value}>
                  {r.value}
                  {r.baseline.requests === 0 && r.incident.requests > 0 ? (
                    <span className="ml-2">
                      <Badge tone="warn">new</Badge>
                    </span>
                  ) : null}
                </td>
                <td className="py-2 px-3 text-right tabular-nums">
                  {formatCount(r.incident.requests)} <span className="text-muted">/ {formatCount(r.baseline.requests)}</span>
                </td>
                <td className="py-2 px-3 text-right tabular-nums">
                  <span className={now - before >= 5 ? 'text-error' : ''}>{pct(now)}</span>{' '}
                  <span className="text-muted">/ {pct(before)}</span>
                </td>
                <td className="py-2 px-3 text-right tabular-nums">
                  {incidentErrors > 0 ? pct((r.incident.errors / incidentErrors) * 100) : '—'}
                </td>
                <td className="py-2 pl-3 text-right tabular-nums">
                  {r.incident.p95 === null ? '—' : formatLatency(r.incident.p95)}{' '}
                  <span className="text-muted">/ {r.baseline.p95 === null ? '—' : formatLatency(r.baseline.p95)}</span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="mt-2 text-[11px] text-muted">Each cell: this window / the baseline before it.</p>
    </div>
  );
}

/**
 * Incident analysis: a window against the stretch just before it, broken down by endpoint, status,
 * country, SDK version, tag, client and user agent, with rule-based findings ranked by how well
 * they explain the change. An AI summary is optional and only phrases the same evidence.
 */
export function AnalysisPage(props: { from: string; to: string; method: string; endpoint: string }) {
  const router = useRouter();
  const projectId = useProjectStore((s) => s.activeProjectId);
  const fallback = useMemo(() => lastHour(), []);
  const params = {
    from: props.from || fallback.from.toISOString(),
    to: props.to || fallback.to.toISOString(),
    method: props.method || null,
    endpoint: props.endpoint || null,
  };
  const [tab, setTab] = useState<Dimension>('endpoint');
  const [draft, setDraft] = useState({
    from: toLocalInput(params.from),
    to: toLocalInput(params.to),
    method: params.method ?? '',
    endpoint: params.endpoint ?? '',
  });

  const query = useQuery({
    queryKey: ['analysis', projectId, params.from, params.to, params.method, params.endpoint],
    queryFn: () => analysisService.get(projectId!, params),
    enabled: !!projectId,
    staleTime: 60_000,
  });
  const ai = useMutation({ mutationFn: () => analysisService.ai(projectId!, params) });
  const d = query.data;

  const go = (next: { from: Date; to: Date; method?: string | null; endpoint?: string | null }) => {
    ai.reset();
    router.replace(analysisUrl({ method: params.method, endpoint: params.endpoint, ...next }));
  };

  return (
    <PageContainer>
      <PageHeader
        title="Incident analysis"
        description="What changed in a time window against the stretch just before it, and which endpoint, status, country, version or client explains it best."
      />

      <Panel id="window" title="Window">
        <div className="flex flex-wrap gap-2">
          {PRESETS.map((p) => (
            <button
              key={p.minutes}
              type="button"
              className={BUTTON.secondary}
              onClick={() => {
                const to = Math.floor(Date.now() / 60_000) * 60_000;
                go({ from: new Date(to - p.minutes * 60_000), to: new Date(to) });
              }}
            >
              {p.label}
            </button>
          ))}
        </div>
        <form
          className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-6"
          onSubmit={(e) => {
            e.preventDefault();
            go({
              from: new Date(draft.from),
              to: new Date(draft.to),
              method: draft.method || null,
              endpoint: draft.endpoint.trim() || null,
            });
          }}
        >
          <div className="md:col-span-2">
            <label htmlFor="an-from" className={LABEL}>
              From
            </label>
            <input
              id="an-from"
              type="datetime-local"
              className={INPUT}
              value={draft.from}
              onChange={(e) => setDraft({ ...draft, from: e.target.value })}
            />
          </div>
          <div className="md:col-span-2">
            <label htmlFor="an-to" className={LABEL}>
              To
            </label>
            <input
              id="an-to"
              type="datetime-local"
              className={INPUT}
              value={draft.to}
              onChange={(e) => setDraft({ ...draft, to: e.target.value })}
            />
          </div>
          <div>
            <label htmlFor="an-method" className={LABEL}>
              Method
            </label>
            <select id="an-method" className={INPUT} value={draft.method} onChange={(e) => setDraft({ ...draft, method: e.target.value })}>
              <option value="">Any</option>
              {['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="an-endpoint" className={LABEL}>
              Endpoint
            </label>
            <input
              id="an-endpoint"
              className={`${INPUT} font-mono`}
              placeholder="all"
              value={draft.endpoint}
              onChange={(e) => setDraft({ ...draft, endpoint: e.target.value })}
            />
          </div>
          <div className="md:col-span-6">
            <button type="submit" className={BUTTON.primary}>
              Analyse
            </button>
          </div>
        </form>
        {d ? (
          <p className="mt-3 text-xs text-secondary">
            {d.scope.text}: {formatDateTime(d.window.from)} – {formatDateTime(d.window.to)}, against {formatDateTime(d.baseline.from)} –{' '}
            {formatDateTime(d.baseline.to)}.{' '}
            <Link
              href={`${ROUTES.dashboard.logs}?from=${encodeURIComponent(d.window.from)}&to=${encodeURIComponent(d.window.to)}&statusClass=error`}
              className="text-primary underline underline-offset-2"
            >
              Failed requests in this window
            </Link>
          </p>
        ) : null}
      </Panel>

      {query.isLoading ? (
        <p className="text-sm text-secondary">Analysing…</p>
      ) : query.isError ? (
        <p role="alert" className="text-sm text-error">
          {apiErrorMessage(query.error, 'Could not analyse this window.')}
        </p>
      ) : d ? (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {(() => {
              const i = d.overall.incident;
              const b = d.overall.baseline;
              const traffic = change(i.requestsPerMinute, b.requestsPerMinute, { higherIsWorse: false });
              const errors = change(i.errorRate, b.errorRate, { unit: 'pts' });
              const p95 = i.p95 !== null && b.p95 !== null ? change(i.p95, b.p95) : { text: '', tone: 'neutral' as Tone };
              return (
                <>
                  <StatCard
                    label="Requests"
                    value={formatCount(i.requests)}
                    hint={`usually ${formatCount(Math.round(b.requestsPerMinute * ((new Date(d.window.to).getTime() - new Date(d.window.from).getTime()) / 60_000)))} in a window this long`}
                  />
                  <StatCard
                    label="Traffic rate"
                    value={`${i.requestsPerMinute}/min`}
                    hint={<span className={TONE_TEXT_CLASS[traffic.tone]}>{traffic.text}</span>}
                  />
                  <StatCard
                    label="Error rate"
                    value={`${i.errorRate}%`}
                    valueTone={i.errorRate >= b.errorRate + 1 ? 'bad' : 'neutral'}
                    hint={<span className={TONE_TEXT_CLASS[errors.tone]}>{errors.text || `usually ${b.errorRate}%`}</span>}
                  />
                  <StatCard
                    label="p95 latency"
                    value={i.p95 === null ? '—' : formatLatency(i.p95)}
                    hint={
                      <span className={TONE_TEXT_CLASS[p95.tone]}>
                        {p95.text || (b.p95 === null ? '' : `usually ${formatLatency(b.p95)}`)}
                      </span>
                    }
                  />
                </>
              );
            })()}
          </div>

          <Panel
            id="summary"
            title="Summary"
            actions={
              d.ai.available ? (
                <button type="button" className={BUTTON.secondary} disabled={ai.isPending} onClick={() => ai.mutate()}>
                  <Sparkles className="h-4 w-4" aria-hidden /> {ai.isPending ? 'Summarising…' : 'Summarise with AI'}
                </button>
              ) : null
            }
          >
            <p className="text-sm leading-relaxed text-on-surface">{d.summary}</p>
            {ai.data ? (
              <div className="mt-4 rounded-lg border border-primary/30 bg-primary/5 p-3">
                <p className="mb-1 flex items-center gap-1 text-xs font-medium text-primary">
                  <Sparkles className="h-3 w-3" aria-hidden /> AI summary
                </p>
                <p className="text-sm leading-relaxed text-on-surface">
                  {ai.data.summary ?? 'The model declined to summarise this window. The findings below are unaffected.'}
                </p>
                <p className="mt-2 text-[11px] text-muted">
                  Generated from the counts on this page (no IP hashes, user agents or request bodies were sent). Check it against the
                  findings.
                </p>
              </div>
            ) : null}
            {ai.isError ? (
              <p role="alert" className="mt-3 text-sm text-error">
                {apiErrorMessage(ai.error, 'The AI summary failed.')}
              </p>
            ) : null}
            {!d.ai.available ? (
              <p className="mt-3 text-[11px] text-muted">AI summaries are off on this server. The findings are computed without them.</p>
            ) : null}
          </Panel>

          <Panel
            id="findings"
            title="Likely causes"
            description="Ranked by how well each explains the change. Every one can be checked against the numbers under it."
          >
            {d.findings.length === 0 ? (
              <p className="text-sm text-secondary">
                Nothing stands out: no endpoint, status, country, version or client behaves differently from the rest.
              </p>
            ) : (
              <ul aria-label="Findings" className="divide-y divide-outline-variant">
                {d.findings.map((f) => (
                  <FindingItem key={`${f.kind}:${f.dimension}:${f.value}`} f={f} />
                ))}
              </ul>
            )}
          </Panel>

          <Panel id="breakdowns" title="Breakdowns">
            <div role="tablist" aria-label="Breakdown" className="mb-4 flex flex-wrap gap-1">
              {DIMENSION_TABS.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  role="tab"
                  aria-selected={tab === t.key}
                  onClick={() => setTab(t.key)}
                  className={`rounded-md px-3 py-1.5 text-sm ${tab === t.key ? 'bg-surface-container-high text-on-surface' : 'text-secondary hover:text-on-surface'}`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <div role="tabpanel">
              <BreakdownTable rows={d.dimensions[tab]} dimension={tab} incidentErrors={d.overall.incident.errors} />
            </div>
          </Panel>
        </>
      ) : null}
    </PageContainer>
  );
}
