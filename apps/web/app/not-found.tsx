import Link from 'next/link';
import { ROUTES } from '@/shared/routes/routes';
import { BrandLink } from '@/shared/layout/PublicNavbar';

export default function GlobalNotFound() {
  return (
    <main className="min-h-screen bg-app text-on-surface flex flex-col items-center justify-center gap-8 p-6">
      <BrandLink />
      <section className="w-full max-w-md rounded-2xl border border-outline-variant bg-surface-container-low p-8 sm:p-10 text-center">
        <p className="text-sm font-medium text-primary mb-2">404</p>
        <h1 className="text-2xl font-semibold tracking-tight text-on-surface mb-3">Page not found</h1>
        <p className="text-sm text-secondary mb-8">There is nothing at this address. Check the link, or head back.</p>
        <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
          <Link
            href={ROUTES.dashboard.overview}
            className="w-full sm:w-auto px-5 py-2.5 rounded-lg bg-primary hover:bg-primary/90 text-on-primary text-sm font-semibold"
          >
            Go to the dashboard
          </Link>
          <Link
            href={ROUTES.home}
            className="w-full sm:w-auto px-5 py-2.5 rounded-lg border border-outline-variant text-sm font-semibold text-on-surface hover:bg-surface-container-high"
          >
            Home page
          </Link>
        </div>
      </section>
    </main>
  );
}
