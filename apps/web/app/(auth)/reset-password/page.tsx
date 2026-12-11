import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ResetPasswordPageClient } from '@/features/auth/ui/ResetPasswordPageClient';

export const metadata: Metadata = {
  title: 'Choose a new password',
  description: 'Set a new password for your ApexMonitor account.',
  robots: { index: false, follow: false },
};

export default function ResetPasswordPage() {
  // The client component reads the link's query string (useSearchParams), which needs a Suspense boundary.
  return (
    <Suspense fallback={null}>
      <ResetPasswordPageClient />
    </Suspense>
  );
}
