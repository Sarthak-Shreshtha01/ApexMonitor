'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { sloService } from '@/features/slos/api/slo.service';
import { STATE_TEXT } from '@/features/slos/model/slo';
import { ROUTES } from '@/shared/routes/routes';
import { Badge, Panel } from '@/shared/ui/Page';

/** Overview strip: each objective's state and budget left, worst first. Hidden until one exists. */
export function SloSummary({ projectId }: { projectId: string | null }) {
  const query = useQuery({
    queryKey: ['slos', projectId],
    queryFn: () => sloService.list(projectId!),
    enabled: !!projectId,
    refetchInterval: 60_000,
  });
  const order = ['breached', 'at_risk', 'healthy', 'no_data'];
  const slos = [...(query.data ?? [])].sort((a, b) => order.indexOf(a.status.state) - order.indexOf(b.status.state));
  if (slos.length === 0) return null;
  return (
    <Panel
      id="slo-summary"
      title="Objectives"
      description="Error budget left over each objective's window."
      actions={
        <Link href={ROUTES.dashboard.slos} className="text-xs text-secondary hover:text-on-surface">
          All SLOs
        </Link>
      }
    >
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {slos.slice(0, 6).map((slo) => {
          const budget = slo.status.budgetRemaining;
          const state = STATE_TEXT[slo.status.state];
          return (
            <li key={slo.id} className="rounded-lg border border-outline-variant p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-sm text-on-surface">{slo.name}</span>
                <Badge tone={state.tone}>{state.label}</Badge>
              </div>
              <div className="mt-2 flex items-baseline justify-between text-xs text-secondary">
                <span>
                  {slo.status.sli === null ? '—' : `${slo.status.sli.toFixed(2)}%`} of {slo.target}%
                </span>
                <span
                  className={`tabular-nums ${budget !== null && budget <= 0 ? 'text-error' : budget !== null && budget < 25 ? 'text-warning' : ''}`}
                >
                  {budget === null ? 'no data' : `${budget.toFixed(0)}% budget`}
                </span>
              </div>
              <div className="mt-1.5 h-1 rounded-full bg-surface-container-high" aria-hidden>
                <div
                  className={`h-1 rounded-full ${budget !== null && budget <= 0 ? 'bg-error' : budget !== null && budget < 25 ? 'bg-warning' : 'bg-success'}`}
                  style={{ width: `${budget === null ? 0 : Math.max(0, Math.min(100, budget))}%` }}
                />
              </div>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}
