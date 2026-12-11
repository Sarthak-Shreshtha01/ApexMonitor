'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { authService } from '@/features/auth/api/auth.service';
import { apiErrorMessage } from '@/shared/api/errors';
import { ROUTES } from '@/shared/routes/routes';
import { BUTTON } from '@/shared/ui/Page';
import { AuthCard, Notice } from './AuthCard';

type State = { kind: 'verifying' } | { kind: 'verified' } | { kind: 'failed'; message: string };

export function VerifyEmailPageClient() {
  const token = useSearchParams().get('token') ?? '';
  const [state, setState] = useState<State>(token ? { kind: 'verifying' } : { kind: 'failed', message: 'This link has no token.' });
  // A link works once: in development React runs effects twice, so send it only once.
  const sent = useRef(false);

  useEffect(() => {
    if (!token || sent.current) return;
    sent.current = true;
    authService
      .verifyEmail(token)
      .then(() => setState({ kind: 'verified' }))
      .catch((err) =>
        setState({ kind: 'failed', message: apiErrorMessage(err, 'This link is invalid, has expired or was already used.') }),
      );
  }, [token]);

  if (state.kind === 'verifying') {
    return (
      <AuthCard title="Confirming your email">
        <p className="text-sm text-secondary" role="status">
          One moment…
        </p>
      </AuthCard>
    );
  }

  if (state.kind === 'verified') {
    return (
      <AuthCard title="Email confirmed">
        <div className="space-y-6">
          <Notice tone="success">Thanks, your email address is confirmed.</Notice>
          <Link href={ROUTES.dashboard.overview} className={`${BUTTON.primary} w-full py-2.5`}>
            Go to the dashboard
          </Link>
        </div>
      </AuthCard>
    );
  }

  return (
    <AuthCard title="We couldn’t confirm your email" subtitle="Confirmation links work once and expire after 24 hours.">
      <div className="space-y-6">
        <Notice tone="error">{state.message}</Notice>
        <p className="text-sm text-secondary">
          Sign in and send a new link from <strong className="text-on-surface">Settings → Profile</strong>.
        </p>
        <Link href={ROUTES.dashboard.settings} className={`${BUTTON.primary} w-full py-2.5`}>
          Open settings
        </Link>
      </div>
    </AuthCard>
  );
}
