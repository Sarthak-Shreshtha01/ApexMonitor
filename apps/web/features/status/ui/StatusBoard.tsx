'use client';

import { useQuery } from '@tanstack/react-query';
import { ComponentStatus, STATUS_TEXT, fetchPublicStatus, headline } from '@/features/status/api/status.service';

const TONE: Record<ComponentStatus, { dot: string; text: string; banner: string }> = {
  operational: { dot: 'bg-success', text: 'text-success', banner: 'border-success/30 bg-success/10' },
  degraded: { dot: 'bg-warning', text: 'text-warning', banner: 'border-warning/30 bg-warning/10' },
  down: { dot: 'bg-error', text: 'text-error', banner: 'border-error/30 bg-error/10' },
};

export function StatusBoard() {
  const query = useQuery({
    queryKey: ['public-status'],
    queryFn: () => fetchPublicStatus(),
    refetchInterval: 30_000,
    retry: 1,
  });
  const unreachable = query.isError;
  const banner = headline(query.data, unreachable);

  return (
    <section className="mx-auto max-w-3xl px-6 py-16">
      <h1 className="text-3xl font-semibold tracking-tight text-on-surface">ApexMonitor status</h1>
      <div role="status" aria-live="polite" className={`mt-8 flex items-center gap-3 rounded-lg border p-5 ${TONE[banner.tone].banner}`}>
        <span aria-hidden className={`h-3 w-3 shrink-0 rounded-full ${TONE[banner.tone].dot}`} />
        <p className="font-semibold text-on-surface">{banner.text}</p>
      </div>

      <ul
        aria-label="Components"
        className="mt-8 divide-y divide-outline-variant/20 rounded-lg border border-outline-variant/20 bg-surface-container"
      >
        {(query.data?.components ?? []).map((c) => {
          const status = unreachable ? 'down' : c.status;
          return (
            <li key={c.id} className="flex items-center justify-between px-5 py-4">
              <span className="text-on-surface">{c.name}</span>
              <span className={`flex items-center gap-2 text-sm font-medium ${TONE[status].text}`}>
                <span aria-hidden className={`h-2 w-2 rounded-full ${TONE[status].dot}`} />
                {STATUS_TEXT[status]}
              </span>
            </li>
          );
        })}
      </ul>

      <p className="mt-4 text-xs text-on-surface-variant">
        {query.data
          ? `Checked ${new Date(query.data.updatedAt).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit', timeZoneName: 'short' })}. `
          : ''}
        This page refreshes every 30 seconds.
      </p>
    </section>
  );
}
