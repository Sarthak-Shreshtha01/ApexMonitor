import type { Metadata } from 'next';
import { StatusBoard } from '@/features/status/ui/StatusBoard';

export const metadata: Metadata = {
  title: 'Status',
  description: 'Whether the ApexMonitor dashboard, ingestion, alerts and notifications are working right now.',
};

export default function StatusPage() {
  return <StatusBoard />;
}
