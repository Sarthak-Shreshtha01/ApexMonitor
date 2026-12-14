'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Laptop, Smartphone } from 'lucide-react';
import { sessionsService, type SignedInSession } from '@/features/settings/api/sessions.service';
import { apiErrorMessage } from '@/shared/api/errors';
import { formatAgo, formatDateTime } from '@/shared/format/dates';

const secondary = 'px-3 py-1.5 border border-outline-variant text-xs font-bold rounded hover:border-outline disabled:opacity-60';

const isPhone = (device: string) => /iOS|Android/.test(device);

/** "Where you're signed in": each device's last use, sign one out, or every one but this. */
export function SessionsSettings() {
  const queryClient = useQueryClient();
  const sessions = useQuery({ queryKey: ['sessions'], queryFn: sessionsService.list });
  // Read once per render of the list; the list refetches on focus, which refreshes "x min ago".
  const [now] = useState(() => Date.now());
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const done = (text: string) => {
    setError('');
    setMessage(text);
    void queryClient.invalidateQueries({ queryKey: ['sessions'] });
  };
  const fail = (e: unknown) => {
    setMessage('');
    setError(apiErrorMessage(e, 'Could not sign that device out. Try again.'));
  };

  const signOut = useMutation({
    mutationFn: (s: SignedInSession) => sessionsService.signOut(s.id),
    onSuccess: (_v, s) => done(`Signed out ${s.device}.`),
    onError: fail,
  });
  const signOutOthers = useMutation({
    mutationFn: sessionsService.signOutOthers,
    onSuccess: (ended) => done(ended === 1 ? 'Signed out 1 other device.' : `Signed out ${ended} other devices.`),
    onError: fail,
  });

  const list = sessions.data ?? [];
  const others = list.filter((s) => !s.current).length;

  return (
    <section
      aria-labelledby="sessions-heading"
      className="bg-surface-container p-4 sm:p-6 rounded-lg border border-outline-variant space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="sessions-heading" className="text-sm font-bold">
          Where you&apos;re signed in
        </h2>
        {others > 0 && (
          <button type="button" className={secondary} disabled={signOutOthers.isPending} onClick={() => signOutOthers.mutate()}>
            {signOutOthers.isPending ? 'Signing out…' : 'Sign out everywhere else'}
          </button>
        )}
      </div>
      <p className="text-xs text-on-surface-variant">
        Don&apos;t recognise a device? Sign it out, then change your password. Signing out takes effect at once.
      </p>

      {sessions.isLoading ? (
        <p className="text-xs text-on-surface-variant">Loading…</p>
      ) : sessions.isError ? (
        <p role="alert" className="text-xs text-error">
          Could not load your sessions.
        </p>
      ) : (
        <ul aria-label="Signed-in devices" className="divide-y divide-outline-variant/40">
          {list.map((s) => {
            const Icon = isPhone(s.device) ? Smartphone : Laptop;
            return (
              <li key={s.id} className="flex items-center gap-3 py-3">
                <Icon className="w-5 h-5 shrink-0 text-on-surface-variant" aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium truncate">
                    {s.device}
                    {s.current && (
                      <span className="ml-2 rounded border border-outline-variant px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-on-surface">
                        This browser
                      </span>
                    )}
                  </p>
                  <p className="text-xs text-on-surface-variant" title={`Signed in ${formatDateTime(s.createdAt)}`}>
                    {s.current ? 'Active now' : `Last active ${formatAgo(s.lastUsedAt, now)}`}
                  </p>
                </div>
                {!s.current && (
                  <button
                    type="button"
                    className={secondary}
                    aria-label={`Sign out ${s.device}`}
                    disabled={signOut.isPending}
                    onClick={() => signOut.mutate(s)}
                  >
                    Sign out
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {message && (
        <p role="status" className="text-xs text-primary">
          {message}
        </p>
      )}
      {error && (
        <p role="alert" className="text-xs text-error">
          {error}
        </p>
      )}
    </section>
  );
}
