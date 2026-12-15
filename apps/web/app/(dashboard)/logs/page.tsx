import type { Metadata } from 'next';
import { LogsExplorer } from '@/features/logs/ui/LogsExplorer';

export const metadata: Metadata = {
  title: 'Logs',
  description: 'Search and inspect application logs with filtering and live context.',
};

type Params = {
  search?: string | string[];
  from?: string | string[];
  to?: string | string[];
  statusClass?: string | string[];
  endpoint?: string | string[];
};
const one = (v: string | string[] | undefined) => (typeof v === 'string' ? v : '');
const STATUS = ['2xx', '3xx', '4xx', '5xx', 'error'] as const;

export default async function LogsPage({ searchParams }: { searchParams: Promise<Params> }) {
  const p = await searchParams;
  const initialSearch = one(p.search);
  const from = one(p.from);
  const to = one(p.to);
  const window = from && to && !Number.isNaN(Date.parse(from)) && !Number.isNaN(Date.parse(to)) ? { from, to } : null;
  const status = STATUS.find((s) => s === one(p.statusClass)) ?? '';
  const endpoint = one(p.endpoint);
  // Keyed so a new search (header, incident link) resets the explorer's filters.
  return (
    <LogsExplorer
      key={[initialSearch, from, to, status, endpoint].join('|')}
      initialSearch={initialSearch}
      initialStatusClass={status}
      initialEndpoint={endpoint}
      window={window}
    />
  );
}
