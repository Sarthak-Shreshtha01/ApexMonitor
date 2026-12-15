'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Check, Copy } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { useProjectStore } from '@/features/projects/state/project.store';
import { tracesService } from '@/features/traces/api/traces.service';
import { logsSearchUrl, ROUTES } from '@/shared/routes/routes';
import { latencyTone, TONE_TEXT_CLASS } from '@/shared/format/severity';
import { formatLatency, regionLabel } from '@/shared/format/metrics';
import { formatDateTime } from '@/shared/format/dates';
import { Badge, BUTTON, PageContainer, Panel, type Tone } from '@/shared/ui/Page';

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
  const latency = latencyTone(r.latencyMs);
  const rows: { label: string; value: React.ReactNode; mono?: boolean }[] = [
    { label: 'Country', value: regionLabel(r.region) },
    { label: 'SDK version', value: r.sdkVersion || '—', mono: true },
    { label: 'User agent', value: r.userAgent || 'Unknown', mono: true },
  ];

  return (
    <PageContainer className="max-w-4xl">
      {backLink}
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0 space-y-2">
          <p className="text-sm text-secondary">Request</p>
          <h1 className="flex flex-wrap items-center gap-3 text-2xl font-semibold tracking-tight text-on-surface">
            <span className="rounded-md border border-outline bg-surface-container px-2 py-0.5 text-sm font-mono">{r.method}</span>
            <span className="font-mono break-all">{r.endpoint}</span>
          </h1>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          <Link href={ROUTES.dashboard.endpoint(r.method, r.endpoint)} className={BUTTON.secondary}>
            Endpoint details
          </Link>
          <Link href={logsSearchUrl(r.endpoint)} className={BUTTON.secondary}>
            Other requests to this endpoint
          </Link>
        </div>
      </header>

      {/* The three things you look at first: how it ended, how long it took, when. */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-outline-variant bg-surface px-4 py-3">
          <p className="text-xs text-secondary">Status</p>
          <p className="mt-1 flex items-center gap-2">
            <Badge tone={statusTone(r.statusCode)}>{r.statusCode}</Badge>
            <span className="text-sm text-on-surface">{statusMeaning(r.statusCode)}</span>
          </p>
        </div>
        <div className="rounded-xl border border-outline-variant bg-surface px-4 py-3">
          <p className="text-xs text-secondary">Duration</p>
          <p className="mt-1 flex items-baseline gap-2">
            <span className={`text-lg font-semibold tabular-nums ${latency === 'neutral' ? 'text-on-surface' : TONE_TEXT_CLASS[latency]}`}>
              {formatLatency(r.latencyMs)}
            </span>
            {latency !== 'neutral' ? <span className="text-xs text-secondary">{latency === 'bad' ? 'Very slow' : 'Slow'}</span> : null}
          </p>
        </div>
        <div className="rounded-xl border border-outline-variant bg-surface px-4 py-3">
          <p className="text-xs text-secondary">Received</p>
          <p className="mt-1 text-sm text-on-surface tabular-nums">{formatDateTime(r.timestamp)}</p>
        </div>
      </div>

      <Panel title="Details" bodyClassName="px-5 pb-2">
        <dl className="divide-y divide-outline-variant">
          <div className="grid grid-cols-1 gap-1 py-3 sm:grid-cols-[180px_1fr] sm:gap-4">
            <dt className="text-sm text-secondary">Request ID</dt>
            <dd className="flex items-center gap-2 min-w-0">
              <code className="text-sm text-on-surface font-mono break-all">{r.traceId}</code>
              <CopyButton value={r.traceId} label="Copy request ID" />
            </dd>
          </div>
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

function statusMeaning(code: number): string {
  if (code >= 500) return 'Server error';
  if (code >= 400) return 'Client error';
  if (code >= 300) return 'Redirect';
  return 'Success';
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      aria-label={copied ? 'Copied' : label}
      title={label}
      onClick={() => {
        void navigator.clipboard.writeText(value).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        });
      }}
      className="shrink-0 rounded p-1 text-secondary hover:bg-surface-container-high hover:text-on-surface"
    >
      {copied ? <Check className="w-4 h-4 text-success" aria-hidden="true" /> : <Copy className="w-4 h-4" aria-hidden="true" />}
    </button>
  );
}
