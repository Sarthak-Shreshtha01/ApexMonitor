'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { formatDateTime } from '@/shared/format/dates';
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

// Same clock as the rest of the app (12 or 24 hour by locale); to the millisecond where there's room.
const time = (iso: string, ms = true) =>
  new Date(iso).toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
    ...(ms ? { fractionalSecondDigits: 3 as const } : {}),
  });

const STALE_AFTER_MS = 5 * 60_000;

/** The current time, refreshed every `everyMs`. */
function useClock(everyMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(id);
  }, [everyMs]);
  return now;
}

/** The newest requests as they arrive, like `tail -f`; each row opens the request. */
export function LiveTail({ logs, isLoading, errorsOnly }: Props) {
  const now = useClock(15_000);
  if (isLoading) return <p className="px-4 py-6 text-sm text-secondary">Loading requests…</p>;
  if (logs.length === 0) {
    return (
      <p className="px-4 py-8 text-center text-sm text-secondary">
        {errorsOnly ? 'No failed requests yet.' : 'Waiting for requests. Send one with your API key and it shows up here within seconds.'}
      </p>
    );
  }
  // Times show no date, so say when the list isn't live: the newest request is older than the live window.
  const newest = new Date(logs[0].timestamp);
  const stale = now - newest.getTime() > STALE_AFTER_MS;
  return (
    <div className="font-mono text-[13px]">
      {stale ? (
        <p className="border-b border-outline-variant bg-surface-container-low px-4 py-2 font-sans text-xs text-secondary">
          No requests in the last 5 minutes. Showing the latest, from {formatDateTime(newest)}.
        </p>
      ) : null}
      <div
        aria-hidden="true"
        className="sticky top-0 z-10 grid grid-cols-[80px_36px_minmax(0,1fr)_56px] sm:grid-cols-[116px_52px_60px_minmax(0,1fr)_72px] gap-3 border-b border-outline-variant bg-surface px-4 py-2 font-sans text-xs font-medium text-secondary"
      >
        <span>Time</span>
        <span>Status</span>
        <span className="hidden sm:block">Method</span>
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
                className={`grid grid-cols-[80px_36px_minmax(0,1fr)_56px] sm:grid-cols-[116px_52px_60px_minmax(0,1fr)_72px] items-center gap-3 border-l-2 px-4 py-1.5 hover:bg-surface-container focus-visible:bg-surface-container ${
                  tone === 'bad' ? 'border-error bg-error/5' : tone === 'warn' ? 'border-warning' : 'border-transparent'
                }`}
              >
                <span className="text-muted tabular-nums whitespace-nowrap" title={time(log.timestamp)}>
                  <span className="sm:hidden">{time(log.timestamp, false)}</span>
                  <span className="hidden sm:inline">{time(log.timestamp)}</span>
                </span>
                <span>
                  <StatusCode code={log.statusCode} />
                </span>
                <span className="hidden sm:block text-on-surface-variant">{log.method}</span>
                <span className="truncate text-on-surface">
                  <span className="sm:hidden mr-1.5 text-on-surface-variant">{log.method}</span>
                  {log.endpoint}
                </span>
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
