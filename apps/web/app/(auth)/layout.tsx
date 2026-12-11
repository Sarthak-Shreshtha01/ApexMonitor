import type { Metadata } from 'next';
import { ReactNode } from 'react';

export const metadata: Metadata = {
  title: 'Authentication',
  description: 'Sign in or register to access ApexMonitor workspaces.',
  robots: {
    index: false,
    follow: false,
  },
};

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col overflow-hidden items-center justify-center relative bg-app text-on-surface font-sans selection:bg-primary/30 px-4 py-8">
      {/* Background Grid Pattern */}
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          backgroundImage: 'radial-gradient(circle, rgba(91, 140, 255, 0.06) 1px, transparent 1px)',
          backgroundSize: '32px 32px',
        }}
      ></div>

      {children}
    </div>
  );
}
