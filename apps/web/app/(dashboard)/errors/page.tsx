import type { Metadata } from 'next';
import { ErrorsExplorer } from '@/features/errors/ui/ErrorsExplorer';

export const metadata: Metadata = { title: 'Errors', description: 'Failed requests grouped by endpoint and status code.' };

export default function ErrorsPage() {
  return <ErrorsExplorer />;
}
