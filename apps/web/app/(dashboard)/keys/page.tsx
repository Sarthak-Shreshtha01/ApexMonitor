import type { Metadata } from 'next';
import { ApiKeysSection } from '@/features/keys/ui/ApiKeysSection';
import { RumKeysSection } from '@/features/keys/ui/RumKeysSection';
import { PageContainer } from '@/shared/ui/Page';

export const metadata: Metadata = {
  title: 'API Keys',
  description: 'Create and revoke server (ingest) and browser (RUM) keys.',
};

export default function KeysPage() {
  return (
    <PageContainer className="space-y-10">
      <ApiKeysSection />
      <RumKeysSection />
    </PageContainer>
  );
}
