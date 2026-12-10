import type { Metadata } from 'next';
import { ApiKeysSection } from '@/features/keys/ui/ApiKeysSection';
import { RumKeysSection } from '@/features/keys/ui/RumKeysSection';

export const metadata: Metadata = {
  title: 'API Keys',
  description: 'Create and revoke server (ingest) and browser (RUM) keys.',
};

export default function KeysPage() {
  return (
    <div className="p-8 max-w-7xl mx-auto space-y-12">
      <ApiKeysSection />
      <RumKeysSection />
    </div>
  );
}
