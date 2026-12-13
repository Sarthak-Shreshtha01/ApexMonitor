import Link from 'next/link';
import { EXTERNAL_LINKS, ROUTES } from '@/shared/routes/routes';

const linkClass = 'text-on-surface-variant text-sm hover:text-primary transition-colors';

/** Public-page footer. Every link goes somewhere real. */
export function Footer() {
  return (
    <footer className="bg-surface-container-lowest py-16 px-6 border-t border-outline-variant/10">
      <div className="max-w-7xl mx-auto flex flex-col md:flex-row justify-between gap-12">
        <div className="max-w-xs">
          <div className="text-2xl font-semibold text-on-surface mb-4">ApexMonitor</div>
          <p className="text-on-surface-variant text-sm leading-relaxed">
            Self-hostable monitoring for HTTP APIs and websites: requests, logs, web analytics and alerts.
          </p>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-12">
          <div>
            <h2 className="text-xs font-bold text-primary-foreground mb-6">Product</h2>
            <ul className="space-y-4">
              <li>
                <Link href="/#features" className={linkClass}>
                  Features
                </Link>
              </li>
              <li>
                <Link href="/#pricing" className={linkClass}>
                  Pricing
                </Link>
              </li>
            </ul>
          </div>
          <div>
            <h2 className="text-xs font-bold text-primary-foreground mb-6">Resources</h2>
            <ul className="space-y-4">
              <li>
                <a href={EXTERNAL_LINKS.docs} target="_blank" rel="noopener noreferrer" className={linkClass}>
                  Documentation
                </a>
              </li>
              <li>
                <a href={EXTERNAL_LINKS.apiReference} target="_blank" rel="noopener noreferrer" className={linkClass}>
                  API reference
                </a>
              </li>
              <li>
                <a href={EXTERNAL_LINKS.repository} target="_blank" rel="noopener noreferrer" className={linkClass}>
                  Source code
                </a>
              </li>
            </ul>
          </div>
          <div>
            <h2 className="text-xs font-bold text-primary-foreground mb-6">Account</h2>
            <ul className="space-y-4">
              <li>
                <Link href={ROUTES.auth.login} className={linkClass}>
                  Sign in
                </Link>
              </li>
              <li>
                <Link href={ROUTES.auth.register} className={linkClass}>
                  Create an account
                </Link>
              </li>
            </ul>
          </div>
        </div>
      </div>

      <div className="max-w-7xl mx-auto mt-16 pt-8 border-t border-outline-variant/10 flex flex-wrap items-center justify-between gap-4">
        <p className="text-on-surface-variant text-xs">© {new Date().getFullYear()} ApexMonitor · Built by Sarthak Shreshtha</p>
        <nav aria-label="Legal" className="flex flex-wrap gap-x-6 gap-y-2">
          <Link href={ROUTES.marketing.status} className="text-on-surface-variant text-xs hover:text-primary transition-colors">
            Status
          </Link>
          <Link href={ROUTES.legal.privacy} className="text-on-surface-variant text-xs hover:text-primary transition-colors">
            Privacy policy
          </Link>
          <Link href={ROUTES.legal.terms} className="text-on-surface-variant text-xs hover:text-primary transition-colors">
            Terms of service
          </Link>
          <Link href={ROUTES.legal.refunds} className="text-on-surface-variant text-xs hover:text-primary transition-colors">
            Refunds
          </Link>
        </nav>
      </div>
    </footer>
  );
}
