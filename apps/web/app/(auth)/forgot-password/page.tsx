import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ForgotPasswordPageClient } from '@/features/auth/ui/ForgotPasswordPageClient';

export const metadata: Metadata = {
  title: 'Reset password',
  description: 'Get a link to reset your ApexMonitor password.',
  robots: { index: false, follow: false },
};

export default function ForgotPasswordPage() {
  // The client component reads the link's query string (useSearchParams), which needs a Suspense boundary.
  return (
    <Suspense fallback={null}>
      <ForgotPasswordPageClient />
    </Suspense>
  );
}
