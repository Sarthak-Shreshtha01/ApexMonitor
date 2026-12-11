'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { authService } from '@/features/auth/api/auth.service';
import { useAuthStore } from '@/features/auth/state/auth.store';
import { apiErrorMessage } from '@/shared/api/errors';
import { ROUTES } from '@/shared/routes/routes';
import { BUTTON, INPUT, LABEL } from '@/shared/ui/Page';
import { AuthCard, backToSignIn, Notice } from './AuthCard';

type State = 'checking' | 'invalid' | 'ready' | 'done';

export const MIN_PASSWORD_LENGTH = 8;

export function ResetPasswordPageClient() {
  const token = useSearchParams().get('token') ?? '';
  const clearAuth = useAuthStore((s) => s.clearAuth);
  const [state, setState] = useState<State>(token ? 'checking' : 'invalid');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    authService
      .isResetLinkValid(token)
      .then((valid) => !cancelled && setState(valid ? 'ready' : 'invalid'))
      .catch(() => !cancelled && setState('invalid'));
    return () => {
      cancelled = true;
    };
  }, [token]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (password.length < MIN_PASSWORD_LENGTH) return setError(`Use at least ${MIN_PASSWORD_LENGTH} characters.`);
    if (password !== confirm) return setError('The two passwords don’t match.');
    setBusy(true);
    try {
      await authService.resetPassword(token, password);
      clearAuth(); // the reset signed out every session, this one included
      setState('done');
    } catch (err) {
      setError(apiErrorMessage(err, 'Could not reset the password. Try again.'));
    } finally {
      setBusy(false);
    }
  };

  if (state === 'checking') {
    return (
      <AuthCard title="Choose a new password">
        <p className="text-sm text-secondary" role="status">
          Checking your link…
        </p>
      </AuthCard>
    );
  }

  if (state === 'invalid') {
    return (
      <AuthCard title="This link doesn’t work" subtitle="Reset links work once and expire after an hour.">
        <div className="space-y-6">
          <Link href={ROUTES.auth.forgotPassword} className={`${BUTTON.primary} w-full py-2.5`}>
            Get a new link
          </Link>
          <p className="text-center">{backToSignIn}</p>
        </div>
      </AuthCard>
    );
  }

  if (state === 'done') {
    return (
      <AuthCard title="Password changed">
        <div className="space-y-6">
          <Notice tone="success">Your password was changed and you were signed out everywhere. Sign in with the new password.</Notice>
          <Link href={ROUTES.auth.login} className={`${BUTTON.primary} w-full py-2.5`}>
            Sign in
          </Link>
        </div>
      </AuthCard>
    );
  }

  return (
    <AuthCard title="Choose a new password" subtitle="Changing it signs you out on every device.">
      <form onSubmit={submit} className="space-y-5" noValidate>
        {error && <Notice tone="error">{error}</Notice>}
        <div>
          <label htmlFor="reset-password" className={LABEL}>
            New password
          </label>
          <input
            id="reset-password"
            type="password"
            autoComplete="new-password"
            required
            minLength={MIN_PASSWORD_LENGTH}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className={INPUT}
            aria-describedby="reset-password-hint"
          />
          <p id="reset-password-hint" className="mt-1.5 text-xs text-secondary">
            At least {MIN_PASSWORD_LENGTH} characters.
          </p>
        </div>
        <div>
          <label htmlFor="reset-confirm" className={LABEL}>
            Confirm new password
          </label>
          <input
            id="reset-confirm"
            type="password"
            autoComplete="new-password"
            required
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            className={INPUT}
          />
        </div>
        <button type="submit" disabled={busy} className={`${BUTTON.primary} w-full py-2.5`}>
          {busy ? 'Saving…' : 'Change password'}
        </button>
      </form>
    </AuthCard>
  );
}
