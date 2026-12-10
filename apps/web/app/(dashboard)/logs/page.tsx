import type { Metadata } from 'next';
import { LogsExplorer } from '@/features/logs/ui/LogsExplorer';

export const metadata: Metadata = {
  title: 'Logs',
  description: 'Search and inspect application logs with filtering and live context.',
};

export default async function LogsPage({ searchParams }: { searchParams: Promise<{ search?: string | string[] }> }) {
  const { search } = await searchParams;
  const initialSearch = typeof search === 'string' ? search : '';
  // Keyed so a new search from the header resets the explorer's filters.
  return <LogsExplorer key={initialSearch} initialSearch={initialSearch} />;
}
