import type { Metadata } from 'next';
import { Suspense } from 'react';
import { VerifyEmailPageClient } from '@/features/auth/ui/VerifyEmailPageClient';

export const metadata: Metadata = {
  title: 'Confirm email',
  description: 'Confirm the email address of your ApexMonitor account.',
  robots: { index: false, follow: false },
};

export default function VerifyEmailPage() {
  // The client component reads the link's query string (useSearchParams), which needs a Suspense boundary.
  return (
    <Suspense fallback={null}>
      <VerifyEmailPageClient />
    </Suspense>
  );
}
