import type { Metadata } from 'next';
import { LiveTrafficPageClient } from '@/features/traffic/ui/LiveTrafficPageClient';

export const metadata: Metadata = {
  title: 'Live traffic',
  description: 'Monitor requests, anomalies, and geographic traffic patterns in real time.',
};

export default function LiveTrafficPage() {
  return <LiveTrafficPageClient />;
}
