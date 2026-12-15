import type { Metadata } from 'next';
import { ActivityLog } from '@/features/activity/ui/ActivityLog';

export const metadata: Metadata = { title: 'Activity', description: 'Who changed what in the project.' };

export default function ActivityPage() {
  return <ActivityLog />;
}
