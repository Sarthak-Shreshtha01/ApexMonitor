import type { Metadata } from 'next';
import { EndpointsList } from '@/features/endpoints/ui/EndpointsList';

export const metadata: Metadata = { title: 'Endpoints', description: 'Every endpoint with its traffic, error rate and latency.' };

export default function EndpointsPage() {
  return <EndpointsList />;
}
