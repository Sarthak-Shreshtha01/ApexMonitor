import type { Metadata } from 'next';
import { SlosPage } from '@/features/slos/ui/SlosPage';

export const metadata: Metadata = { title: 'SLOs', description: 'Service level objectives with error budgets and burn rates.' };

export default function Page() {
  return <SlosPage />;
}
