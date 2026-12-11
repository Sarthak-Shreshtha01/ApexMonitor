import Link from 'next/link';
import { ROUTES } from '@/shared/routes/routes';
import { BUTTON } from '@/shared/ui/Page';

export default function DashboardNotFound() {
  return (
    <div className="grid min-h-[60vh] place-items-center px-6">
      <div className="max-w-md text-center">
        <p className="text-sm font-medium text-primary mb-2">404</p>
        <h1 className="text-2xl font-semibold text-on-surface mb-2">Page not found</h1>
        <p className="text-sm text-secondary mb-6">This page doesn&apos;t exist, or it has moved.</p>
        <div className="flex gap-3 justify-center">
          <Link href={ROUTES.dashboard.overview} className={BUTTON.primary}>
            Go to Overview
          </Link>
          <Link href={ROUTES.dashboard.logs} className={BUTTON.secondary}>
            Open logs
          </Link>
        </div>
      </div>
    </div>
  );
}
