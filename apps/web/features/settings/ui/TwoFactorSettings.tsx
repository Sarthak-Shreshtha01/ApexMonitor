'use client';

import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ShieldCheck } from 'lucide-react';
import QRCode from 'qrcode';
import { mfaService } from '@/features/settings/api/mfa.service';
import { apiErrorMessage } from '@/shared/api/errors';

const input =
  'w-full bg-surface-container-lowest border border-outline-variant/30 rounded-lg py-2 px-3 text-on-surface font-mono tracking-widest focus:outline-none focus:ring-1 focus:ring-primary text-sm';
const primary = 'px-4 py-2 bg-primary text-on-primary text-xs font-bold rounded disabled:opacity-60';
const secondary = 'px-4 py-2 border border-outline-variant text-xs font-bold rounded hover:border-outline disabled:opacity-60';

/** Recovery codes, shown once, with copy and download. */
function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const text = codes.join('\n');
  return (
    <div className="space-y-3">
      <p className="text-xs text-on-surface-variant">
        Save these recovery codes somewhere safe (a password manager is ideal). Each one signs you in once if you lose your phone. They will
        not be shown again.
      </p>
      <ul aria-label="Recovery codes" className="grid grid-cols-2 gap-2 rounded-lg bg-surface-container-lowest p-3 font-mono text-sm">
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={secondary} onClick={() => void navigator.clipboard.writeText(text)}>
          Copy
        </button>
        <a
          className={secondary}
          download="apexmonitor-recovery-codes.txt"
          href={`data:text/plain;charset=utf-8,${encodeURIComponent(text + '\n')}`}
        >
          Download
        </a>
        <button type="button" className={primary} onClick={onDone}>
          I saved them
        </button>
      </div>
    </div>
  );
}

/** Two-factor sign-in: set up with an authenticator app, turn off, or replace recovery codes. */
export function TwoFactorSettings() {
  const queryClient = useQueryClient();
  const status = useQuery({ queryKey: ['mfaStatus'], queryFn: mfaService.status });
  const [setup, setSetup] = useState<{ secret: string; otpauthUri: string } | null>(null);
  const [qr, setQr] = useState<string>('');
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState<string[] | null>(null);
  const [action, setAction] = useState<'disable' | 'codes' | null>(null);
  const [error, setError] = useState('');

  // The QR code is drawn in the browser: the secret never goes to a third-party service.
  useEffect(() => {
    if (!setup) return;
    let live = true;
    void QRCode.toDataURL(setup.otpauthUri, { margin: 1, width: 200 }).then((url) => live && setQr(url));
    return () => {
      live = false;
    };
  }, [setup]);

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['mfaStatus'] });
    void queryClient.invalidateQueries({ queryKey: ['userProfile'] });
  };
  const fail = (e: unknown) => {
    setError(apiErrorMessage(e, 'Something went wrong.'));
    setCode('');
  };

  const start = useMutation({ mutationFn: mfaService.setup, onSuccess: (s) => (setError(''), setSetup(s)), onError: fail });
  const enable = useMutation({
    mutationFn: () => mfaService.enable(code.trim()),
    onSuccess: (recovery) => {
      setSetup(null);
      setQr('');
      setCode('');
      setError('');
      setCodes(recovery);
      refresh();
    },
    onError: fail,
  });
  const confirm = useMutation({
    mutationFn: async () =>
      action === 'disable' ? (await mfaService.disable(code.trim()), null) : mfaService.newRecoveryCodes(code.trim()),
    onSuccess: (recovery) => {
      setAction(null);
      setCode('');
      setError('');
      if (recovery) setCodes(recovery);
      refresh();
    },
    onError: fail,
  });

  const enabled = status.data?.enabled ?? false;

  return (
    <section aria-labelledby="mfa-heading" className="bg-surface-container p-4 sm:p-6 rounded-lg border border-outline-variant space-y-4">
      <div className="flex items-center gap-2">
        <ShieldCheck className="w-5 h-5 text-primary" aria-hidden />
        <h2 id="mfa-heading" className="text-sm font-bold">
          Two-factor sign-in
        </h2>
        {status.data && (
          <span className={`ml-auto text-xs font-bold ${enabled ? 'text-primary' : 'text-secondary'}`}>{enabled ? 'On' : 'Off'}</span>
        )}
      </div>

      {error && (
        <p role="alert" className="text-xs text-error">
          {error}
        </p>
      )}

      {codes ? (
        <RecoveryCodes codes={codes} onDone={() => setCodes(null)} />
      ) : setup ? (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            enable.mutate();
          }}
        >
          <p className="text-xs text-on-surface-variant">
            Scan this with an authenticator app (Google Authenticator, 1Password, Authy…), then enter the code it shows.
          </p>
          {qr && (
            // eslint-disable-next-line @next/next/no-img-element -- a data: URL drawn in the browser; next/image adds nothing
            <img src={qr} alt="QR code for your authenticator app" width={200} height={200} className="rounded bg-white p-1" />
          )}
          <p className="text-xs text-on-surface-variant">
            Can&apos;t scan? Enter this key: <code className="font-mono break-all text-on-surface">{setup.secret}</code>
          </p>
          <label htmlFor="mfa-setup-code" className="text-xs font-semibold">
            Code from the app
          </label>
          <input
            id="mfa-setup-code"
            className={input}
            inputMode="numeric"
            autoComplete="one-time-code"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            required
          />
          <div className="flex gap-2">
            <button type="submit" className={primary} disabled={enable.isPending}>
              Turn on
            </button>
            <button type="button" className={secondary} onClick={() => (setSetup(null), setCode(''), setError(''))}>
              Cancel
            </button>
          </div>
        </form>
      ) : action ? (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            confirm.mutate();
          }}
        >
          <label htmlFor="mfa-confirm-code" className="text-xs font-semibold">
            {action === 'disable' ? 'Enter a code to turn two-factor sign-in off' : 'Enter a code to replace your recovery codes'}
          </label>
          <input
            id="mfa-confirm-code"
            className={input}
            placeholder="123456 or a recovery code"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            required
          />
          <div className="flex gap-2">
            <button type="submit" className={primary} disabled={confirm.isPending}>
              {action === 'disable' ? 'Turn off' : 'Get new codes'}
            </button>
            <button type="button" className={secondary} onClick={() => (setAction(null), setCode(''), setError(''))}>
              Cancel
            </button>
          </div>
        </form>
      ) : enabled ? (
        <div className="space-y-3">
          <p className="text-xs text-on-surface-variant">
            Signing in needs a code from your authenticator app. {status.data?.recoveryCodesLeft ?? 0} recovery codes left.
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={secondary} onClick={() => setAction('codes')}>
              New recovery codes
            </button>
            <button type="button" className={secondary} onClick={() => setAction('disable')}>
              Turn off
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-xs text-on-surface-variant">
            Protect your account with a code from an authenticator app as well as your password.
          </p>
          <button type="button" className={primary} onClick={() => start.mutate()} disabled={start.isPending || status.isLoading}>
            Set up
          </button>
        </div>
      )}
    </section>
  );
}
