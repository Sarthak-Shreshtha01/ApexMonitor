import Link from 'next/link';
import type { ReactNode } from 'react';
import { Activity } from 'lucide-react';
import { ROUTES } from '@/shared/routes/routes';

/** The frame shared by the account pages (forgot / reset password, verify email). */
export function AuthCard({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <main className="relative z-10 w-full max-w-md px-4 sm:px-6">
      <Link href={ROUTES.home} className="mb-8 flex items-center justify-center gap-2 text-on-surface">
        <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary">
          <Activity className="h-5 w-5 text-on-primary" aria-hidden="true" />
        </span>
        <span className="text-lg font-bold">ApexMonitor</span>
      </Link>
      <section className="rounded-2xl border border-outline-variant bg-surface-container p-6 shadow-2xl sm:p-8">
        <h1 className="text-xl font-bold text-on-surface">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-secondary">{subtitle}</p>}
        <div className="mt-6">{children}</div>
      </section>
    </main>
  );
}

export function Notice({ tone, children }: { tone: 'success' | 'error' | 'info'; children: ReactNode }) {
  const styles = {
    success: 'border-success/30 bg-success/10 text-on-surface',
    error: 'border-error/30 bg-error/10 text-error',
    info: 'border-primary/30 bg-primary/10 text-on-surface',
  }[tone];
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={`rounded-lg border p-3 text-sm ${styles}`}>
      {children}
    </div>
  );
}

export const backToSignIn = (
  <Link href={ROUTES.auth.login} className="text-sm font-semibold text-primary hover:underline underline-offset-4">
    Back to sign in
  </Link>
);
