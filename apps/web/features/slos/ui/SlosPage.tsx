'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useProjectStore } from '@/features/projects/state/project.store';
import { sloService, type Slo, type SloInput } from '@/features/slos/api/slo.service';
import { budgetPreview, burnTone, describeSlo, STATE_TEXT } from '@/features/slos/model/slo';
import { apiErrorMessage } from '@/shared/api/errors';
import { formatCount, formatLatency } from '@/shared/format/metrics';
import { TONE_TEXT_CLASS } from '@/shared/format/severity';
import { ROUTES } from '@/shared/routes/routes';
import { Badge, BUTTON, INPUT, LABEL, PageContainer, PageHeader, Panel, StatCard } from '@/shared/ui/Page';
import { Sparkline } from '@/shared/ui/charts/Sparkline';
import { CHART } from '@/shared/ui/charts/chartColors';

const LATENCY_THRESHOLDS = [100, 250, 500, 1000, 2500, 5000];
const EMPTY: SloInput = { name: '', kind: 'availability', method: null, endpoint: null, target: 99.9, thresholdMs: null, windowDays: 30 };

const pct = (n: number | null, digits = 2) => (n === null ? '—' : `${n.toFixed(digits)}%`);

function SloForm({ initial, onDone, projectId }: { initial?: Slo; onDone: () => void; projectId: string }) {
  const client = useQueryClient();
  const [form, setForm] = useState<SloInput>(initial ? { ...initial } : EMPTY);
  const set = <K extends keyof SloInput>(key: K, value: SloInput[K]) => setForm((f) => ({ ...f, [key]: value }));
  const save = useMutation({
    mutationFn: () => {
      if (!initial) return sloService.create(projectId, form);
      const { kind: _kind, ...rest } = form;
      void _kind;
      return sloService.update(projectId, initial.id, initial.kind === 'latency' ? rest : { ...rest, thresholdMs: undefined });
    },
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['slos', projectId] });
      onDone();
    },
  });
  const preview = budgetPreview(form.target, form.windowDays);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
      className="grid grid-cols-1 gap-4 md:grid-cols-6"
      aria-label={initial ? `Edit ${initial.name}` : 'New objective'}
    >
      <div className="md:col-span-3">
        <label htmlFor="slo-name" className={LABEL}>
          Name
        </label>
        <input
          id="slo-name"
          required
          maxLength={120}
          className={INPUT}
          value={form.name}
          onChange={(e) => set('name', e.target.value)}
          placeholder="Checkout succeeds"
        />
      </div>
      <div className="md:col-span-3">
        <span className={LABEL} id="slo-kind-label">
          Measures
        </span>
        <div role="radiogroup" aria-labelledby="slo-kind-label" className="flex gap-2">
          {(['availability', 'latency'] as const).map((k) => (
            <label
              key={k}
              className={`flex-1 cursor-pointer rounded-lg border px-3 py-2 text-sm ${form.kind === k ? 'border-primary/60 bg-primary/10 text-on-surface' : 'border-outline text-secondary'} ${initial ? 'cursor-not-allowed opacity-60' : ''}`}
            >
              <input
                type="radio"
                name="slo-kind"
                className="sr-only"
                checked={form.kind === k}
                disabled={!!initial}
                onChange={() => setForm((f) => ({ ...f, kind: k, thresholdMs: k === 'latency' ? (f.thresholdMs ?? 500) : null }))}
              />
              {k === 'availability' ? 'Availability (no 5xx)' : 'Latency (under a threshold)'}
            </label>
          ))}
        </div>
      </div>
      <div className="md:col-span-1">
        <label htmlFor="slo-method" className={LABEL}>
          Method
        </label>
        <select id="slo-method" className={INPUT} value={form.method ?? ''} onChange={(e) => set('method', e.target.value || null)}>
          <option value="">Any</option>
          {['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => (
            <option key={m}>{m}</option>
          ))}
        </select>
      </div>
      <div className="md:col-span-3">
        <label htmlFor="slo-endpoint" className={LABEL}>
          Endpoint <span className="font-normal text-muted">(empty = every endpoint)</span>
        </label>
        <input
          id="slo-endpoint"
          className={`${INPUT} font-mono`}
          value={form.endpoint ?? ''}
          onChange={(e) => set('endpoint', e.target.value || null)}
          placeholder="/api/checkout"
        />
      </div>
      <div className="md:col-span-2">
        <label htmlFor="slo-window" className={LABEL}>
          Window
        </label>
        <select
          id="slo-window"
          className={INPUT}
          value={form.windowDays}
          onChange={(e) => set('windowDays', Number(e.target.value) as 7 | 30)}
        >
          <option value={30}>Rolling 30 days</option>
          <option value={7}>Rolling 7 days</option>
        </select>
      </div>
      <div className="md:col-span-2">
        <label htmlFor="slo-target" className={LABEL}>
          Target (%)
        </label>
        <input
          id="slo-target"
          type="number"
          required
          min={50}
          max={99.999}
          step={0.001}
          className={INPUT}
          value={form.target}
          onChange={(e) => set('target', Number(e.target.value))}
        />
      </div>
      {form.kind === 'latency' ? (
        <div className="md:col-span-2">
          <label htmlFor="slo-threshold" className={LABEL}>
            Within
          </label>
          <select
            id="slo-threshold"
            className={INPUT}
            value={form.thresholdMs ?? 500}
            onChange={(e) => set('thresholdMs', Number(e.target.value))}
          >
            {LATENCY_THRESHOLDS.map((ms) => (
              <option key={ms} value={ms}>
                {formatLatency(ms)}
              </option>
            ))}
          </select>
        </div>
      ) : (
        <div className="md:col-span-2" />
      )}
      <p className="md:col-span-6 text-xs text-secondary">
        Error budget: {preview.perThousand} bad requests per 1,000, or about {preview.downtimeMinutes.toLocaleString()} minutes of full
        outage over {form.windowDays} days.
      </p>
      {save.isError ? (
        <p role="alert" className="md:col-span-6 text-sm text-error">
          {apiErrorMessage(save.error, 'Could not save the objective.')}
        </p>
      ) : null}
      <div className="md:col-span-6 flex gap-2">
        <button type="submit" className={BUTTON.primary} disabled={save.isPending}>
          {save.isPending ? 'Saving…' : initial ? 'Save changes' : 'Create objective'}
        </button>
        <button type="button" className={BUTTON.ghost} onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function SloCard({ slo, projectId }: { slo: Slo; projectId: string }) {
  const client = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const remove = useMutation({
    mutationFn: () => sloService.remove(projectId, slo.id),
    onSuccess: () => client.invalidateQueries({ queryKey: ['slos', projectId] }),
  });
  const s = slo.status;
  const state = STATE_TEXT[s.state];
  const budget = s.budgetRemaining;
  const budgetWidth = budget === null ? 0 : Math.max(0, Math.min(100, budget));
  const trend = s.daily.map((d) => d.budgetRemaining ?? 100);

  return (
    <li className="rounded-xl border border-outline-variant bg-surface">
      <div className="flex flex-wrap items-start justify-between gap-3 px-5 pt-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-on-surface">{slo.name}</h3>
            <Badge tone={state.tone}>{state.label}</Badge>
          </div>
          <p className="mt-0.5 text-xs text-secondary">
            {describeSlo(slo, formatLatency)} · target {slo.target}% over {slo.windowDays} days
          </p>
        </div>
        <div className="flex items-center gap-1">
          {slo.endpoint && slo.method ? (
            <Link href={ROUTES.dashboard.endpoint(slo.method, slo.endpoint)} className={BUTTON.ghost}>
              Endpoint
            </Link>
          ) : null}
          <button type="button" className={BUTTON.ghost} aria-label={`Edit ${slo.name}`} onClick={() => setEditing((v) => !v)}>
            <Pencil className="h-4 w-4" aria-hidden />
          </button>
          {confirming ? (
            <>
              <button type="button" className={BUTTON.danger} disabled={remove.isPending} onClick={() => remove.mutate()}>
                Delete for everyone
              </button>
              <button type="button" className={BUTTON.ghost} onClick={() => setConfirming(false)}>
                Keep
              </button>
            </>
          ) : (
            <button type="button" className={BUTTON.ghost} aria-label={`Delete ${slo.name}`} onClick={() => setConfirming(true)}>
              <Trash2 className="h-4 w-4" aria-hidden />
            </button>
          )}
        </div>
      </div>

      {editing ? (
        <div className="border-t border-outline-variant mt-4 p-5">
          <SloForm initial={slo} projectId={projectId} onDone={() => setEditing(false)} />
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-4 p-5 md:grid-cols-5">
          <div>
            <p className="text-xs text-secondary">Compliance</p>
            <p
              className={`text-xl font-semibold tabular-nums ${s.sli !== null && s.sli >= slo.target ? 'text-success' : s.sli === null ? 'text-on-surface' : 'text-error'}`}
            >
              {pct(s.sli, 3)}
            </p>
            <p className="text-[11px] text-muted">{formatCount(s.total)} requests</p>
          </div>
          <div className="col-span-2">
            <p className="text-xs text-secondary">Error budget left</p>
            <p
              className={`text-xl font-semibold tabular-nums ${budget === null ? 'text-on-surface' : budget <= 0 ? 'text-error' : budget < 25 ? 'text-warning' : 'text-on-surface'}`}
            >
              {budget === null ? '—' : `${budget.toFixed(1)}%`}
            </p>
            <div className="mt-1 h-1.5 rounded-full bg-surface-container-high" aria-hidden>
              <div
                className={`h-1.5 rounded-full ${budget !== null && budget < 25 ? (budget <= 0 ? 'bg-error' : 'bg-warning') : 'bg-success'}`}
                style={{ width: `${budgetWidth}%` }}
              />
            </div>
            <p className="mt-1 text-[11px] text-muted">
              {formatCount(s.bad)} bad of {formatCount(s.allowedBad)} allowed
            </p>
          </div>
          <div>
            <p className="text-xs text-secondary">Burn rate</p>
            <p className="text-sm tabular-nums">
              <span className={TONE_TEXT_CLASS[burnTone(s.burnRate1h)]}>{s.burnRate1h === null ? '—' : `${s.burnRate1h.toFixed(1)}×`}</span>
              <span className="text-muted"> 1h</span>
            </p>
            <p className="text-sm tabular-nums">
              <span className={TONE_TEXT_CLASS[burnTone(s.burnRate6h)]}>{s.burnRate6h === null ? '—' : `${s.burnRate6h.toFixed(1)}×`}</span>
              <span className="text-muted"> 6h</span>
            </p>
          </div>
          <div>
            <p className="text-xs text-secondary">Budget over the window</p>
            {trend.length > 1 ? (
              <Sparkline values={trend} color={budget !== null && budget <= 0 ? CHART.error : CHART.success} />
            ) : (
              <p className="text-sm text-muted">—</p>
            )}
          </div>
        </div>
      )}
      {remove.isError ? (
        <p role="alert" className="px-5 pb-4 text-sm text-error">
          {apiErrorMessage(remove.error, 'Could not delete the objective.')}
        </p>
      ) : null}
    </li>
  );
}

/** Service level objectives: targets for availability and latency, with error budgets and burn rates. */
export function SlosPage() {
  const projectId = useProjectStore((s) => s.activeProjectId);
  const [creating, setCreating] = useState(false);
  const query = useQuery({
    queryKey: ['slos', projectId],
    queryFn: () => sloService.list(projectId!),
    enabled: !!projectId,
    refetchInterval: 60_000,
  });
  const slos = query.data ?? [];
  const count = (state: string) => slos.filter((s) => s.status.state === state).length;

  return (
    <PageContainer>
      <PageHeader
        title="SLOs"
        description="Objectives for availability and latency, the error budget each leaves, and how fast it is burning. Shared with everyone on the project."
        actions={
          !creating ? (
            <button type="button" className={BUTTON.primary} onClick={() => setCreating(true)}>
              <Plus className="h-4 w-4" aria-hidden /> New objective
            </button>
          ) : null
        }
      />
      {creating && projectId ? (
        <Panel id="new-slo" title="New objective">
          <SloForm projectId={projectId} onDone={() => setCreating(false)} />
        </Panel>
      ) : null}

      {query.isLoading ? (
        <p className="text-sm text-secondary">Loading…</p>
      ) : query.isError ? (
        <p role="alert" className="text-sm text-error">
          Couldn&apos;t load objectives. Try refreshing the page.
        </p>
      ) : slos.length === 0 ? (
        <Panel>
          <p className="text-sm text-secondary">
            No objectives yet. Start with one for your most important endpoint, for example 99.9% of checkouts without a server error over
            30 days.
          </p>
        </Panel>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard label="Objectives" value={slos.length} />
            <StatCard label="Healthy" value={count('healthy')} valueTone={count('healthy') ? 'good' : 'neutral'} />
            <StatCard
              label="At risk"
              value={count('at_risk')}
              valueTone={count('at_risk') ? 'warn' : 'neutral'}
              hint="under 25% budget, or burning fast"
            />
            <StatCard label="Breached" value={count('breached')} valueTone={count('breached') ? 'bad' : 'neutral'} hint="budget spent" />
          </div>
          <ul aria-label="Objectives" className="space-y-3">
            {[...slos]
              .sort(
                (a, b) =>
                  ['breached', 'at_risk', 'healthy', 'no_data'].indexOf(a.status.state) -
                  ['breached', 'at_risk', 'healthy', 'no_data'].indexOf(b.status.state),
              )
              .map((slo) => (
                <SloCard key={slo.id} slo={slo} projectId={projectId!} />
              ))}
          </ul>
          <p className="text-xs text-secondary">
            Burn rate 1× spends the budget exactly over the window; 14.4× for an hour is the usual page-someone line for a 30-day objective.
            Hours aggregated before 5xx were counted separately use all errors (4xx + 5xx); run{' '}
            <code className="font-mono">npm run db:backfill:server-errors</code> to fix them.
          </p>
        </>
      )}
    </PageContainer>
  );
}
