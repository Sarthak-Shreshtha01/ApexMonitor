import type { Metadata } from 'next';
import { EndpointDetail } from '@/features/endpoints/ui/EndpointDetail';

export const metadata: Metadata = {
  title: 'Endpoint',
  description: 'One endpoint in depth: latency, status codes, slowest requests and clients.',
};

type Params = { method?: string | string[]; path?: string | string[] };
const one = (v: string | string[] | undefined) => (typeof v === 'string' ? v : '');

export default async function EndpointPage({ searchParams }: { searchParams: Promise<Params> }) {
  const params = await searchParams;
  const method = one(params.method).toUpperCase() || 'GET';
  const path = one(params.path);
  return <EndpointDetail key={`${method} ${path}`} method={method} path={path} />;
}
