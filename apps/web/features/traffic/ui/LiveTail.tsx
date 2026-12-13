'use client';

import Link from 'next/link';
import type { LogItem } from '@/features/logs/api/logs.service';
import { ROUTES } from '@/shared/routes/routes';
import { formatLatency } from '@/shared/format/metrics';
import { latencyTone, statusTone, TONE_TEXT_CLASS } from '@/shared/format/severity';
import { StatusCode } from '@/shared/ui/StatusCode';

interface Props {
  logs: LogItem[];
  isLoading: boolean;
  errorsOnly: boolean;
}

const time = (iso: string) => {
  const d = new Date(iso);
  // Same clock as the rest of the app (12 or 24 hour by locale), to the millisecond.
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', fractionalSecondDigits: 3 });
};

/** The newest requests as they arrive, like `tail -f`; each row opens the request. */
export function LiveTail({ logs, isLoading, errorsOnly }: Props) {
  if (isLoading) return <p className="px-4 py-6 text-sm text-secondary">Loading requests…</p>;
  if (logs.length === 0) {
    return (
      <p className="px-4 py-8 text-center text-sm text-secondary">
        {errorsOnly ? 'No failed requests yet.' : 'Waiting for requests. Send one with your API key and it shows up here within seconds.'}
      </p>
    );
  }
  return (
    <div className="font-mono text-[13px]">
      <div
        aria-hidden="true"
        className="sticky top-0 z-10 grid grid-cols-[96px_52px_60px_minmax(0,1fr)_72px] gap-3 border-b border-outline-variant bg-surface px-4 py-2 font-sans text-xs font-medium text-secondary"
      >
        <span>Time</span>
        <span>Status</span>
        <span>Method</span>
        <span>Endpoint</span>
        <span className="text-right">Duration</span>
      </div>
      <ul aria-label="Newest requests">
        {logs.map((log) => {
          const tone = statusTone(log.statusCode);
          return (
            <li key={log.reqId}>
              <Link
                href={ROUTES.dashboard.requestDetail(log.reqId)}
                aria-label={`${log.statusCode} ${log.method} ${log.endpoint}, ${formatLatency(log.latencyMs)}, open request`}
                className={`grid grid-cols-[96px_52px_60px_minmax(0,1fr)_72px] items-center gap-3 border-l-2 px-4 py-1.5 hover:bg-surface-container focus-visible:bg-surface-container ${
                  tone === 'bad' ? 'border-error bg-error/5' : tone === 'warn' ? 'border-warning' : 'border-transparent'
                }`}
              >
                <span className="text-muted tabular-nums">{time(log.timestamp)}</span>
                <span>
                  <StatusCode code={log.statusCode} />
                </span>
                <span className="text-on-surface-variant">{log.method}</span>
                <span className="truncate text-on-surface">{log.endpoint}</span>
                <span className={`text-right tabular-nums ${TONE_TEXT_CLASS[latencyTone(log.latencyMs)]}`}>
                  {formatLatency(log.latencyMs)}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
