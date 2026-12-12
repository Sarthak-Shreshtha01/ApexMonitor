'use client';

import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { useProjectStore } from '@/features/projects/state/project.store';
import { tracesService } from '@/features/traces/api/traces.service';
import { ROUTES } from '@/shared/routes/routes';
import { formatLatency, regionLabel } from '@/shared/format/metrics';
import { formatDateTime } from '@/shared/format/dates';
import { Badge, PageContainer, Panel, type Tone } from '@/shared/ui/Page';

export function statusTone(code: number): Tone {
  if (code >= 500) return 'bad';
  if (code >= 400) return 'warn';
  if (code >= 300) return 'info';
  return 'good';
}

const backLink = (
  <Link href={ROUTES.dashboard.logs} className="inline-flex items-center gap-1.5 text-sm text-secondary hover:text-on-surface">
    <ArrowLeft className="w-4 h-4" aria-hidden="true" /> Back to logs
  </Link>
);

/** One request: what was called, how it went, and everything recorded with it. */
export function RequestDetailPageClient({ requestId }: { requestId: string }) {
  const activeProjectId = useProjectStore((state) => state.activeProjectId);

  const query = useQuery({
    queryKey: ['traceDetail', requestId, activeProjectId],
    queryFn: () => tracesService.detail(requestId, activeProjectId as string),
    enabled: Boolean(requestId && activeProjectId),
  });

  if (!activeProjectId) {
    return (
      <PageContainer>
        <p className="text-sm text-secondary">Select a project to view this request.</p>
      </PageContainer>
    );
  }

  if (query.isLoading) {
    return (
      <PageContainer>
        <p className="text-sm text-secondary">Loading request details…</p>
      </PageContainer>
    );
  }

  if (query.isError || !query.data) {
    return (
      <PageContainer>
        {backLink}
        <Panel>
          <h1 className="text-xl font-semibold text-on-surface mb-1">Request not found</h1>
          <p className="text-sm text-secondary">It may be older than the retention period, or it belongs to another project.</p>
        </Panel>
      </PageContainer>
    );
  }

  const r = query.data;
  const rows: { label: string; value: React.ReactNode; mono?: boolean }[] = [
    { label: 'Request ID', value: r.traceId, mono: true },
    { label: 'Time', value: formatDateTime(r.timestamp) },
    { label: 'Status', value: <Badge tone={statusTone(r.statusCode)}>{r.statusCode}</Badge> },
    { label: 'Duration', value: formatLatency(r.latencyMs) },
    { label: 'Country', value: regionLabel(r.region) },
    { label: 'SDK version', value: r.sdkVersion || '—', mono: true },
    { label: 'User agent', value: r.userAgent || 'Unknown', mono: true },
  ];

  return (
    <PageContainer className="max-w-4xl">
      {backLink}
      <header className="space-y-2">
        <p className="text-sm text-secondary">Request details</p>
        <h1 className="flex flex-wrap items-center gap-3 text-2xl font-semibold tracking-tight text-on-surface">
          <span className="rounded-md border border-outline bg-surface-container px-2 py-0.5 text-sm font-mono">{r.method}</span>
          <span className="font-mono break-all">{r.endpoint}</span>
        </h1>
        <p className="text-sm text-secondary">
          <Badge tone={statusTone(r.statusCode)}>{r.statusCode}</Badge> <span className="ml-2">in {formatLatency(r.latencyMs)}</span>
          <span className="ml-2">· {formatDateTime(r.timestamp)}</span>
        </p>
      </header>

      <Panel title="Details" bodyClassName="px-5 pb-2">
        <dl className="divide-y divide-outline-variant">
          {rows.map((row) => (
            <div key={row.label} className="grid grid-cols-1 gap-1 py-3 sm:grid-cols-[180px_1fr] sm:gap-4">
              <dt className="text-sm text-secondary">{row.label}</dt>
              <dd className={`text-sm text-on-surface break-all ${row.mono ? 'font-mono' : ''}`}>{row.value}</dd>
            </div>
          ))}
          <div className="grid grid-cols-1 gap-1 py-3 sm:grid-cols-[180px_1fr] sm:gap-4">
            <dt className="text-sm text-secondary">Tags</dt>
            <dd className="flex flex-wrap gap-2">
              {r.tags.length === 0 ? <span className="text-sm text-muted">None</span> : r.tags.map((tag) => <Badge key={tag}>{tag}</Badge>)}
            </dd>
          </div>
        </dl>
      </Panel>
    </PageContainer>
  );
}
