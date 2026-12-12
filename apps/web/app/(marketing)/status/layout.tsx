import type { ReactNode } from 'react';
import { Footer } from '@/shared/layout/Footer';
import { PublicNavbar } from '@/shared/layout/PublicNavbar';

export default function StatusLayout({ children }: { children: ReactNode }) {
  return (
    <div className="bg-surface text-on-surface min-h-screen overflow-x-hidden">
      <PublicNavbar />
      <main className="pt-16">{children}</main>
      <Footer />
    </div>
  );
}
