import type { Metadata } from 'next';
import { PlanOverview } from '@/features/billing/ui/PlanOverview';

export const metadata: Metadata = {
  title: 'Billing',
  description: 'Your current plan and limits.',
};

export default function BillingPage() {
  return <PlanOverview />;
}
