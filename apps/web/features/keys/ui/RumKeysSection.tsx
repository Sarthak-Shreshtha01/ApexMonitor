'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BUTTON } from '@/shared/ui/Page';
import { Trash2 } from 'lucide-react';
import { keysService } from '@/features/keys/api/keys.service';
import { useProjectStore } from '@/features/projects/state/project.store';
import { useActiveProject } from '@/features/projects/hooks/useActiveProject';
import { apiErrorMessage } from '@/shared/api/errors';
import { formatDateTime } from '@/shared/format/dates';

/** The snippet a site owner pastes into their app. */
export function browserSdkSnippet(apiUrl: string, rumKey: string): string {
  return `import { createBrowserRumClient } from '@apexmonitor/browser-sdk';

const rum = createBrowserRumClient({
  baseUrl: '${apiUrl}',
  rumKey: '${rumKey}',
});

rum.start();
rum.trackPageView(window.location.pathname);`;
}

/** Browser (RUM) keys for the active project: list, create (shown once with a snippet), revoke. */
export function RumKeysSection() {
  const queryClient = useQueryClient();
  const projectId = useProjectStore((state) => state.activeProjectId);
  // Creating and revoking keys is for owners; the API refuses developers (KI-52).
  const canManage = useActiveProject()?.role === 'owner';
  const [label, setLabel] = useState('');
  const [origins, setOrigins] = useState('');
  const [createdKey, setCreatedKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const keysQuery = useQuery({
    queryKey: ['rumKeys', projectId],
    queryFn: () => keysService.listRum(projectId!),
    enabled: !!projectId,
  });

  const createMutation = useMutation({
    mutationFn: () =>
      keysService.createRum({
        projectId: projectId!,
        label: label.trim(),
        allowedOrigins: origins
          .split(/[\s,]+/)
          .map((o) => o.trim())
          .filter(Boolean),
      }),
    onSuccess: (key) => {
      setCreatedKey(key);
      setLabel('');
      setOrigins('');
      setError(null);
      void queryClient.invalidateQueries({ queryKey: ['rumKeys', projectId] });
    },
    onError: (err) => setError(apiErrorMessage(err, 'Could not create the key.')),
  });

  const revokeMutation = useMutation({
    mutationFn: (keyId: number) => keysService.revokeRum(keyId, projectId!),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['rumKeys', projectId] }),
    onError: (err) => setError(apiErrorMessage(err, 'Could not revoke the key.')),
  });

  if (!projectId) return null;

  const onSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!label.trim()) {
      setError('Give the key a label, for example the site it is for.');
      return;
    }
    createMutation.mutate();
  };

  const keys = keysQuery.data ?? [];
  const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? '';

  return (
    <section aria-labelledby="rum-keys-heading" className="space-y-4">
      <div>
        <h2 id="rum-keys-heading" className="text-lg font-semibold tracking-tight text-on-surface">
          Browser (RUM) keys
        </h2>
        <p className="mt-1 text-sm text-secondary max-w-2xl">
          For the browser SDK on your website. These keys end up in public JavaScript, so restrict each one to your site&apos;s origins.
        </p>
      </div>

      {!canManage && <p className="text-xs text-secondary">Only project owners can create or revoke browser keys.</p>}
      {canManage && (
        <form onSubmit={onSubmit} className="grid grid-cols-1 md:grid-cols-[1fr_2fr_auto] gap-3 items-start">
          <div>
            <label htmlFor="rum-key-label" className="block text-xs text-secondary mb-1">
              Label
            </label>
            <input
              id="rum-key-label"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="e.g. Marketing site"
              className="w-full bg-surface-container-lowest border border-outline-variant rounded-lg px-3 py-2 text-sm text-on-surface focus:outline-none focus:border-primary"
            />
          </div>
          <div>
            <label htmlFor="rum-key-origins" className="block text-xs text-secondary mb-1">
              Allowed origins
            </label>
            <input
              id="rum-key-origins"
              value={origins}
              onChange={(e) => setOrigins(e.target.value)}
              placeholder="https://shop.example.com"
              aria-describedby="rum-key-origins-help"
              className="w-full bg-surface-container-lowest border border-outline-variant rounded-lg px-3 py-2 text-sm text-on-surface focus:outline-none focus:border-primary font-mono"
            />
            <p id="rum-key-origins-help" className="mt-1 text-[11px] text-secondary">
              Separate several with commas. Leave empty to accept any site (not recommended).
            </p>
          </div>
          <button type="submit" disabled={createMutation.isPending} className={`md:mt-5 ${BUTTON.primary} disabled:opacity-60`}>
            {createMutation.isPending ? 'Generating…' : 'Generate browser key'}
          </button>
        </form>
      )}

      {error ? (
        <p role="alert" className="text-sm text-error">
          {error}
        </p>
      ) : null}

      {createdKey ? (
        <div role="status" className="rounded-lg border border-primary/40 bg-surface-container-low p-4 space-y-3">
          <p className="text-sm text-on-surface">
            Copy this key now. It won&apos;t be shown again: <code className="font-mono break-all">{createdKey}</code>
          </p>
          <pre tabIndex={0} className="overflow-x-auto rounded bg-app border border-outline-variant p-3 text-xs text-primary-foreground">
            {browserSdkSnippet(apiUrl, createdKey)}
          </pre>
          <button
            type="button"
            onClick={() => void navigator.clipboard.writeText(browserSdkSnippet(apiUrl, createdKey))}
            className="text-xs font-bold text-primary hover:underline"
          >
            Copy snippet
          </button>
        </div>
      ) : null}

      <div className="relative overflow-x-auto rounded-xl border border-outline-variant">
        <table className="w-full text-left text-sm">
          <thead className="bg-surface-container text-xs font-bold text-secondary">
            <tr>
              <th scope="col" className="px-4 sm:px-6 py-3">
                Label
              </th>
              <th scope="col" className="px-4 sm:px-6 py-3">
                Key
              </th>
              <th scope="col" className="px-4 sm:px-6 py-3">
                Allowed origins
              </th>
              <th scope="col" className="px-4 sm:px-6 py-3 hidden md:table-cell">
                Last used
              </th>
              <th scope="col" className="px-4 sm:px-6 py-3">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {keys.map((key) => (
              <tr key={key.id} className="border-t border-outline-variant bg-surface hover:bg-surface-container-low transition-colors">
                <td className="px-4 sm:px-6 py-3.5 font-semibold text-on-surface">{key.label}</td>
                <td className="px-4 sm:px-6 py-3.5">
                  <code className="font-mono text-xs text-primary-foreground bg-app px-2.5 py-1 rounded border border-outline-variant whitespace-nowrap">
                    {key.keyPrefix}…
                  </code>
                </td>
                <td className="px-4 sm:px-6 py-3.5 font-mono text-xs text-secondary">
                  {key.allowedOrigins.length > 0 ? key.allowedOrigins.join(', ') : <span className="text-tertiary">Any site</span>}
                </td>
                <td className="hidden md:table-cell px-4 sm:px-6 py-3.5 font-mono text-xs text-secondary">
                  {key.lastUsedAt ? formatDateTime(key.lastUsedAt) : 'Never'}
                </td>
                <td className="px-4 sm:px-6 py-3.5 text-right">
                  {canManage && (
                    <button
                      type="button"
                      aria-label={`Revoke browser key ${key.label}`}
                      onClick={() => {
                        if (window.confirm(`Revoke "${key.label}"? Sites using it stop sending data immediately.`)) {
                          revokeMutation.mutate(key.id);
                        }
                      }}
                      className="p-1.5 text-secondary hover:text-error"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {!keysQuery.isLoading && keys.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 sm:px-6 py-5 bg-surface text-secondary">
                  No browser keys yet.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </section>
  );
}
