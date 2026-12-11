'use client';

import { useState } from 'react';
import { X } from 'lucide-react';
import { authService } from '@/features/auth/api/auth.service';
import { apiErrorMessage } from '@/shared/api/errors';

const DISMISS_KEY = 'apexmonitor.verify-banner-dismissed';

/** Shown under the header until the address is confirmed; can be hidden for this browser session. */
export function VerifyEmailBanner({ email }: { email: string }) {
  const [hidden, setHidden] = useState(() => typeof window !== 'undefined' && sessionStorage.getItem(DISMISS_KEY) === email);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  if (hidden) return null;

  const resend = async () => {
    setBusy(true);
    try {
      const result = await authService.sendVerification();
      setNote(result.sent ? 'Sent. Check your inbox.' : result.alreadyVerified ? 'Already confirmed.' : 'A link was sent a moment ago.');
    } catch (err) {
      setNote(apiErrorMessage(err, 'Could not send the email.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-warning/30 bg-warning/10 px-4 py-2 text-sm text-on-surface sm:px-6 lg:px-8">
      <span>
        Confirm your email address: we sent a link to <strong className="font-medium">{email}</strong>.
      </span>
      <button type="button" onClick={resend} disabled={busy} className="font-medium text-primary hover:underline disabled:opacity-60">
        {busy ? 'Sending…' : 'Resend link'}
      </button>
      {note ? (
        <span role="status" className="text-xs text-secondary">
          {note}
        </span>
      ) : null}
      <button
        type="button"
        aria-label="Hide this reminder"
        onClick={() => {
          sessionStorage.setItem(DISMISS_KEY, email);
          setHidden(true);
        }}
        className="ml-auto rounded p-1 text-secondary hover:text-on-surface"
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}
