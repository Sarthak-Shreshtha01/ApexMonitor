import type { Metadata } from 'next';
import { Suspense } from 'react';
import { InvitePageClient } from '@/features/settings/ui/InvitePageClient';

export const metadata: Metadata = {
  title: 'Invitation',
  description: 'Accept an invitation to an ApexMonitor project.',
  robots: { index: false, follow: false },
};

export default function InvitePage() {
  // The client component reads the link's token (useSearchParams), which needs a Suspense boundary.
  return (
    <Suspense fallback={null}>
      <InvitePageClient />
    </Suspense>
  );
}
