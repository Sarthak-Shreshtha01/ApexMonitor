import Link from 'next/link';
import type { LogItem } from '@/features/logs/api/logs.service';
import { ROUTES } from '@/shared/routes/routes';
import { formatLatency } from '@/shared/format/metrics';
import { Badge } from '@/shared/ui/Page';

interface Props {
  logs: LogItem[];
  /** All 4xx/5xx requests in the timeframe (the list shows the newest ones). */
  total: number;
  timeframe: string;
  isLoading: boolean;
}

/** The newest failed requests; each opens its request details. */
export function TerminalStream({ logs, total, timeframe, isLoading }: Props) {
  return (
    <section aria-label="Recent errors" className="rounded-xl border border-outline-variant bg-surface min-w-0">
      <div className="flex items-center justify-between gap-3 px-5 pt-4 pb-3">
        <h2 className="text-sm font-semibold text-on-surface">Recent errors</h2>
        <span className="text-xs text-secondary">
          {total > logs.length
            ? `Newest ${logs.length} of ${total.toLocaleString('en-US')}`
            : `${total.toLocaleString('en-US')} in the last ${timeframe}`}
        </span>
      </div>

      <div className="max-h-80 overflow-y-auto custom-scrollbar border-t border-outline-variant">
        {isLoading ? (
          <p className="px-5 py-4 text-sm text-secondary">Loading recent errors…</p>
        ) : logs.length === 0 ? (
          <p className="px-5 py-6 text-sm text-secondary">No 4xx or 5xx responses in the last {timeframe}.</p>
        ) : (
          <ul className="divide-y divide-outline-variant">
            {logs.map((log) => (
              <li key={log.reqId}>
                <Link
                  href={ROUTES.dashboard.requestDetail(log.reqId)}
                  aria-label={`${log.statusCode} ${log.method} ${log.endpoint}, open request`}
                  className="grid grid-cols-[56px_minmax(0,1fr)_auto] sm:grid-cols-[80px_56px_minmax(0,1fr)_64px_auto] items-center gap-3 px-5 py-2.5 text-sm hover:bg-surface-container focus-visible:bg-surface-container"
                >
                  <span className="hidden sm:block text-xs text-muted tabular-nums">
                    {new Date(log.timestamp).toLocaleTimeString([], { hour12: false })}
                  </span>
                  <span className="text-xs font-mono text-on-surface-variant">{log.method}</span>
                  <span className="truncate font-mono text-[13px] text-on-surface">{log.endpoint}</span>
                  <span className="hidden sm:block text-right text-xs text-secondary tabular-nums">{formatLatency(log.latencyMs)}</span>
                  <Badge tone={log.statusCode >= 500 ? 'bad' : 'warn'}>{log.statusCode}</Badge>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
