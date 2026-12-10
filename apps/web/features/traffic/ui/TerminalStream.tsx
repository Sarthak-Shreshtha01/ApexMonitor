import Link from 'next/link';
import type { LogItem } from '@/features/logs/api/logs.service';
import { ROUTES } from '@/shared/routes/routes';
import { formatLatency } from '@/shared/format/metrics';

interface TerminalStreamProps {
  logs: LogItem[];
  /** All 4xx/5xx requests in the timeframe (the list shows the newest ones). */
  total: number;
  timeframe: string;
  isLoading: boolean;
}

export function TerminalStream({ logs, total, timeframe, isLoading }: TerminalStreamProps) {
  return (
    <section className="h-60 sm:h-56 md:h-48 border-t border-outline-variant bg-app flex flex-col min-h-0" aria-label="Recent errors">
      <div className="px-4 py-2 border-b border-surface-container-low flex justify-between items-center bg-surface">
        <h2 className="text-[10px] font-bold text-tertiary uppercase tracking-widest">Recent errors (4xx/5xx)</h2>
        <span className="text-[10px] font-mono text-secondary">
          {total > logs.length
            ? `Newest ${logs.length} of ${total.toLocaleString('en-US')}`
            : `${total.toLocaleString('en-US')} in the last ${timeframe}`}
        </span>
      </div>

      <div className="flex-1 overflow-y-auto font-mono text-[10px] p-2 space-y-1 custom-scrollbar">
        {isLoading ? (
          <div className="text-secondary px-2 py-2">Loading recent errors…</div>
        ) : logs.length === 0 ? (
          <div className="text-secondary px-2 py-2">No 4xx or 5xx responses in the last {timeframe}.</div>
        ) : (
          logs.map((log) => {
            const rowTone = log.statusCode >= 500 ? 'text-primary font-bold' : 'text-tertiary';

            return (
              <Link
                key={log.reqId}
                href={ROUTES.dashboard.traceDetail(log.reqId)}
                className={`${rowTone} hover:bg-surface-container-high focus-visible:bg-surface-container-high px-2 py-2 rounded md:rounded-none grid grid-cols-[72px_44px_minmax(0,1fr)] md:grid-cols-[72px_44px_minmax(0,1fr)_54px_64px] gap-x-3 gap-y-1 items-center`}
                aria-label={`${log.statusCode} ${log.method} ${log.endpoint}, open request`}
              >
                <span className="text-muted text-[9px] md:text-[10px]">
                  {new Date(log.timestamp).toLocaleTimeString([], { hour12: false })}
                </span>
                <span className="text-[10px] md:w-12">{log.method}</span>
                <span className="min-w-0 truncate text-[10px] md:text-xs">{log.endpoint}</span>
                <span className="hidden md:block text-right text-[10px]">{log.statusCode}</span>
                <span className="hidden md:block text-right text-[10px]">{formatLatency(log.latencyMs)}</span>
              </Link>
            );
          })
        )}
      </div>
    </section>
  );
}
