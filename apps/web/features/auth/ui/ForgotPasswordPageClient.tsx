'use client';

import { useState } from 'react';
import { authService } from '@/features/auth/api/auth.service';
import { apiErrorMessage } from '@/shared/api/errors';
import { BUTTON, INPUT, LABEL } from '@/shared/ui/Page';
import { AuthCard, backToSignIn, Notice } from './AuthCard';

export function ForgotPasswordPageClient() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await authService.forgotPassword(email.trim());
      setSent(true);
    } catch (err) {
      setError(apiErrorMessage(err, 'Could not send the reset email. Try again.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthCard title="Reset your password" subtitle="Enter the email you sign in with and we'll send you a link to choose a new password.">
      {sent ? (
        <div className="space-y-6">
          <Notice tone="success">
            If an account uses <strong>{email.trim()}</strong>, a reset link is on its way. It works once and expires in an hour. Check your
            spam folder if it doesn&apos;t arrive in a few minutes.
          </Notice>
          <div className="flex items-center justify-between">
            {backToSignIn}
            <button type="button" className={BUTTON.ghost} onClick={() => setSent(false)}>
              Use a different email
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-5">
          {error && <Notice tone="error">{error}</Notice>}
          <div>
            <label htmlFor="forgot-email" className={LABEL}>
              Email
            </label>
            <input
              id="forgot-email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={INPUT}
              placeholder="you@company.com"
            />
          </div>
          <button type="submit" disabled={busy} className={`${BUTTON.primary} w-full py-2.5`}>
            {busy ? 'Sending…' : 'Send reset link'}
          </button>
          <p className="text-center">{backToSignIn}</p>
        </form>
      )}
    </AuthCard>
  );
}
