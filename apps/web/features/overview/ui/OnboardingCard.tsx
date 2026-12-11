'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { keysService } from '@/features/keys/api/keys.service';
import { apiErrorMessage } from '@/shared/api/errors';
import { EXTERNAL_LINKS, ROUTES } from '@/shared/routes/routes';
import { ingestSnippet, SNIPPETS, type Snippet } from '../onboarding-snippets';

const POLL_MS = 5_000;

/**
 * Shown on Overview until the project's first request arrives: create a key, send a request,
 * and watch for it (polls while visible).
 */
export function OnboardingCard({ projectId }: { projectId: string }) {
  const queryClient = useQueryClient();
  const [snippet, setSnippet] = useState<Snippet>('curl');
  const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? '';

  const createKey = useMutation({
    mutationFn: () => keysService.create({ projectId, label: 'Getting started' }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['keys'] }),
  });
  const key = createKey.data?.plaintextKey ?? null;

  // Check for the first request every few seconds while this card is on screen.
  useEffect(() => {
    const timer = setInterval(() => {
      void queryClient.invalidateQueries({ queryKey: ['metrics'] });
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [queryClient]);

  return (
    <section aria-labelledby="onboarding-heading" className="rounded-lg border border-primary/40 bg-surface-container p-5 sm:p-6 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div>
          <h3 id="onboarding-heading" className="text-base font-bold text-on-surface">
            Send your first request
          </h3>
          <p className="mt-1 text-sm text-secondary">
            This project has no requests in this timeframe yet. Three steps and this page fills in by itself.
          </p>
        </div>
        <p role="status" className="inline-flex items-center gap-2 text-xs font-mono text-secondary whitespace-nowrap">
          <span className="w-2 h-2 rounded-full bg-primary animate-pulse" aria-hidden="true" />
          Waiting for the first request…
        </p>
      </div>

      <ol className="space-y-5 text-sm">
        <li className="space-y-2">
          <p className="font-bold text-on-surface">1. Create an ingest key</p>
          {key ? (
            <p className="text-secondary">
              Copy it now; it won&apos;t be shown again: <code className="font-mono text-on-surface break-all">{key}</code>
            </p>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => createKey.mutate()}
                disabled={createKey.isPending}
                className="px-4 py-2 rounded bg-primary text-on-primary text-xs font-bold disabled:opacity-60"
              >
                {createKey.isPending ? 'Creating…' : 'Create an ingest key'}
              </button>
              <span className="text-xs text-secondary">
                or use an existing one from{' '}
                <Link href={ROUTES.dashboard.keys} className="text-primary underline">
                  Keys
                </Link>
                .
              </span>
            </div>
          )}
          {createKey.isError ? (
            <p role="alert" className="text-xs text-error">
              {apiErrorMessage(createKey.error, 'Could not create a key.')}
            </p>
          ) : null}
        </li>

        <li className="space-y-2">
          <p className="font-bold text-on-surface">2. Send a request</p>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Snippet language">
            {SNIPPETS.map((kind) => (
              <button
                key={kind}
                type="button"
                aria-pressed={snippet === kind}
                onClick={() => setSnippet(kind)}
                className={`px-3 py-1 rounded text-xs font-bold border ${snippet === kind ? 'border-primary text-on-surface' : 'border-outline-variant text-secondary hover:text-white'}`}
              >
                {kind}
              </button>
            ))}
          </div>
          <pre tabIndex={0} className="overflow-x-auto rounded bg-app border border-outline-variant p-3 text-xs text-primary-foreground">
            {ingestSnippet(snippet, apiUrl, key ?? 'YOUR_INGEST_KEY')}
          </pre>
          <div className="flex flex-wrap gap-4 text-xs">
            <button
              type="button"
              onClick={() => void navigator.clipboard.writeText(ingestSnippet(snippet, apiUrl, key ?? 'YOUR_INGEST_KEY'))}
              className="font-bold text-primary hover:underline"
            >
              Copy snippet
            </button>
            <a
              href={EXTERNAL_LINKS.apiReference}
              target="_blank"
              rel="noopener noreferrer"
              className="text-secondary hover:text-on-surface"
            >
              Ingest API reference
            </a>
          </div>
        </li>

        <li>
          <p className="font-bold text-on-surface">3. Watch it arrive</p>
          <p className="text-secondary">Requests show up here within a few seconds of being sent.</p>
        </li>
      </ol>
    </section>
  );
}
