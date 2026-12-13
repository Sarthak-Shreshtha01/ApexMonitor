'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Activity, Menu, X } from 'lucide-react';
import { EXTERNAL_LINKS, ROUTES } from '@/shared/routes/routes';

const LINK = 'text-sm font-medium text-on-surface-variant hover:text-on-surface transition-colors';

/** Brand mark + name, linking home; the same mark the dashboard sidebar uses. */
export function BrandLink({ className = '' }: { className?: string }) {
  return (
    <Link href={ROUTES.home} className={`flex items-center gap-2.5 text-on-surface ${className}`} aria-label="ApexMonitor home">
      <span className="w-7 h-7 rounded-lg bg-primary flex items-center justify-center text-on-primary">
        <Activity className="w-4 h-4" aria-hidden="true" />
      </span>
      <span className="text-base font-semibold tracking-tight">ApexMonitor</span>
    </Link>
  );
}

export function PublicNavbar() {
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const close = () => setIsMenuOpen(false);

  return (
    <nav aria-label="Main" className="w-full border-b border-outline-variant/20 sticky top-0 z-50 bg-surface/80 backdrop-blur-xl">
      <div className="flex items-center justify-between gap-4 px-4 sm:px-6 lg:px-12 h-16">
        <BrandLink />
        <div className="hidden md:flex items-center gap-8">
          <Link href="/#features" className={LINK}>
            Features
          </Link>
          <Link href="/#pricing" className={LINK}>
            Pricing
          </Link>
          <a href={EXTERNAL_LINKS.docs} target="_blank" rel="noopener noreferrer" className={LINK}>
            Docs
          </a>
          <Link href={ROUTES.marketing.status} className={LINK}>
            Status
          </Link>
        </div>
        <div className="hidden sm:flex items-center gap-2">
          <Link
            href={ROUTES.auth.login}
            className="text-sm font-medium text-on-surface hover:bg-surface-container-high px-4 py-2 rounded-lg transition-colors"
          >
            Sign in
          </Link>
          <Link
            href={ROUTES.auth.register}
            className="bg-primary hover:bg-primary/90 text-on-primary text-sm font-semibold px-4 py-2 rounded-lg transition-colors"
          >
            Get started
          </Link>
        </div>
        <button
          type="button"
          className="sm:hidden p-2 rounded-lg text-on-surface hover:bg-surface-container-high"
          onClick={() => setIsMenuOpen((open) => !open)}
          aria-expanded={isMenuOpen}
          aria-label={isMenuOpen ? 'Close menu' : 'Open menu'}
        >
          {isMenuOpen ? <X className="w-5 h-5" aria-hidden /> : <Menu className="w-5 h-5" aria-hidden />}
        </button>
      </div>

      {isMenuOpen ? (
        <div className="sm:hidden border-t border-outline-variant/20 px-4 py-4 bg-surface/95 backdrop-blur-xl flex flex-col gap-4">
          <Link href="/#features" className={LINK} onClick={close}>
            Features
          </Link>
          <Link href="/#pricing" className={LINK} onClick={close}>
            Pricing
          </Link>
          <a href={EXTERNAL_LINKS.docs} target="_blank" rel="noopener noreferrer" className={LINK}>
            Docs
          </a>
          <Link href={ROUTES.marketing.status} className={LINK} onClick={close}>
            Status
          </Link>
          <div className="pt-2 flex gap-3">
            <Link
              href={ROUTES.auth.login}
              className="flex-1 text-center text-sm font-medium text-on-surface border border-outline-variant px-4 py-2 rounded-lg"
              onClick={close}
            >
              Sign in
            </Link>
            <Link
              href={ROUTES.auth.register}
              className="flex-1 text-center bg-primary text-on-primary text-sm font-semibold px-4 py-2 rounded-lg"
              onClick={close}
            >
              Get started
            </Link>
          </div>
        </div>
      ) : null}
    </nav>
  );
}
