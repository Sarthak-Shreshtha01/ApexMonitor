import type { Metadata } from 'next';
import { InsightsExplorer } from '@/features/insights/ui/InsightsExplorer';

export const metadata: Metadata = {
  title: 'Insights',
  description: 'Latency anomalies detected automatically for your project.',
};

export default function InsightsPage() {
  return <InsightsExplorer />;
}
