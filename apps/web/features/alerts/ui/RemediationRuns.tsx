'use client';

import { useQuery } from '@tanstack/react-query';
import { alertsErrorMessage, alertsService, type RemediationRun } from '../api/alerts.service';
import { formatDateTime } from '@/shared/format/dates';
import { Badge, type Tone } from '@/shared/ui/Page';

const STATUS: Record<RemediationRun['status'], { label: string; tone: Tone }> = {
  dry_run: { label: 'Dry run', tone: 'info' },
  succeeded: { label: 'Called', tone: 'good' },
  retrying: { label: 'Retrying', tone: 'warn' },
  failed: { label: 'Failed', tone: 'bad' },
};

const host = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

/** Remediation hooks the project's rules called (or, in dry run, would have called). */
export function RemediationRuns({ projectId }: { projectId: string }) {
  const runs = useQuery({
    queryKey: ['alerts', 'remediations', projectId],
    queryFn: () => alertsService.listRemediations(projectId, 20),
    refetchInterval: 30_000,
  });
  if (runs.data?.length === 0) return null;
  return (
    <div className="space-y-4">
      <h2 className="text-base font-semibold tracking-tight text-on-surface">Remediation</h2>
      <div className="bg-surface-container-low rounded-xl border border-outline-variant divide-y divide-outline-variant">
        {runs.isLoading && <p className="p-5 text-sm text-secondary">Loading…</p>}
        {runs.isError && <p className="p-5 text-sm text-error">{alertsErrorMessage(runs.error)}</p>}
        <ul aria-label="Remediation runs">
          {runs.data?.map((run) => {
            const s = STATUS[run.status];
            return (
              <li key={run.id} className="flex flex-wrap items-start gap-3 p-4">
                <Badge tone={s.tone}>{s.label}</Badge>
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-on-surface">
                    {run.ruleName} <span className="text-secondary">→</span> <span className="font-mono text-xs">{host(run.url)}</span>
                  </p>
                  <p className="text-[11px] text-secondary">
                    {formatDateTime(run.createdAt)}
                    {run.responseStatus ? ` · HTTP ${run.responseStatus}` : ''}
                    {run.attempts > 1 ? ` · ${run.attempts} attempts` : ''}
                    {run.error ? ` · ${run.error}` : ''}
                  </p>
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
