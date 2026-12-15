import type { Metadata } from 'next';
import { AnalysisPage } from '@/features/analysis/ui/AnalysisPage';

export const metadata: Metadata = {
  title: 'Incident analysis',
  description: 'What changed in a time window against the period before it, and the most likely causes.',
};

type Params = { from?: string | string[]; to?: string | string[]; method?: string | string[]; endpoint?: string | string[] };
const one = (v: string | string[] | undefined) => (typeof v === 'string' ? v : '');

export default async function Page({ searchParams }: { searchParams: Promise<Params> }) {
  const p = await searchParams;
  return <AnalysisPage from={one(p.from)} to={one(p.to)} method={one(p.method).toUpperCase()} endpoint={one(p.endpoint)} />;
}
