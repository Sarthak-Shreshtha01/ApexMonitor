'use client';

import { useState } from 'react';
import { KeyRound } from 'lucide-react';
import { authService } from '@/features/auth/api/auth.service';
import { apiErrorMessage } from '@/shared/api/errors';
import { isAxiosError } from 'axios';

/**
 * The second sign-in step when two-factor is on: a 6-digit code from the authenticator app, or
 * one of the recovery codes. `onDone` gets the access token; `onRestart` returns to the password
 * step (the server ends the challenge after 5 minutes or 5 wrong codes).
 */
export function MfaCodeStep({
  mfaToken,
  onDone,
  onRestart,
}: {
  mfaToken: string;
  onDone: (accessToken: string) => void;
  onRestart: () => void;
}) {
  const [code, setCode] = useState('');
  const [useRecovery, setUseRecovery] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [expired, setExpired] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const { accessToken } = await authService.completeMfaLogin(mfaToken, code.trim());
      onDone(accessToken);
    } catch (err: unknown) {
      if (isAxiosError(err) && err.response?.data?.error === 'MFA_EXPIRED') setExpired(true);
      setError(apiErrorMessage(err, 'That code is not right.'));
      setCode('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-6" aria-label="Two-factor code">
      <div className="flex items-start gap-3 rounded-lg border border-outline-variant/30 bg-surface-container-lowest p-4">
        <KeyRound className="w-5 h-5 text-primary shrink-0 mt-0.5" aria-hidden />
        <p className="text-sm text-on-surface-variant">
          {useRecovery
            ? 'Enter one of the recovery codes you saved when you turned on two-factor sign-in. Each code works once.'
            : 'Open your authenticator app and enter the 6-digit code for ApexMonitor.'}
        </p>
      </div>

      {error && (
        <div role="alert" className="p-3 bg-error/10 border border-error/30 rounded-lg text-error text-sm font-medium">
          {error}
        </div>
      )}

      {expired ? (
        <button type="button" onClick={onRestart} className="w-full py-4 bg-primary text-on-primary font-bold rounded-lg text-sm">
          Sign in again
        </button>
      ) : (
        <>
          <div className="space-y-2">
            <label htmlFor="mfa-code" className="text-xs text-on-surface-variant font-semibold px-1">
              {useRecovery ? 'Recovery code' : 'Authentication code'}
            </label>
            <input
              id="mfa-code"
              autoFocus
              required
              value={code}
              onChange={(e) => setCode(e.target.value)}
              autoComplete="one-time-code"
              inputMode={useRecovery ? 'text' : 'numeric'}
              pattern={useRecovery ? undefined : '[0-9 ]{6,7}'}
              maxLength={useRecovery ? 32 : 7}
              placeholder={useRecovery ? 'xxxxx-xxxxx' : '123456'}
              className="w-full bg-surface-container-lowest border border-outline-variant/30 rounded-lg py-3 px-4 text-on-surface tracking-widest font-mono focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary text-sm"
            />
          </div>
          <button
            type="submit"
            disabled={busy}
            className="w-full py-4 bg-primary hover:bg-primary/90 text-on-primary font-bold rounded-lg transition-all text-sm disabled:opacity-70"
          >
            {busy ? 'Checking...' : 'Verify'}
          </button>
          <div className="flex justify-between text-xs">
            <button
              type="button"
              className="font-semibold text-primary hover:underline underline-offset-4"
              onClick={() => {
                setUseRecovery((v) => !v);
                setCode('');
                setError('');
              }}
            >
              {useRecovery ? 'Use the authenticator app' : 'Use a recovery code'}
            </button>
            <button type="button" className="font-semibold text-secondary hover:underline underline-offset-4" onClick={onRestart}>
              Cancel
            </button>
          </div>
        </>
      )}
    </form>
  );
}
