import type { Metadata } from 'next';
import { RequestDetailPageClient } from '@/features/traces/ui/RequestDetailPageClient';

export const metadata: Metadata = {
  title: 'Request details',
  description: 'Status, duration and metadata of one request.',
};

// Route params are a Promise in this Next.js version; reading `params.id` directly gives undefined.
export default async function RequestDetailView({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <RequestDetailPageClient requestId={decodeURIComponent(id)} />;
}
