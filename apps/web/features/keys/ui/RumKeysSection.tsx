'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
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
        <h2 id="rum-keys-heading" className="text-lg font-bold text-white">
          Browser (RUM) keys
        </h2>
        <p className="text-sm text-secondary">
          For the browser SDK on your website. These keys end up in public JavaScript, so restrict each one to your site&apos;s origins.
        </p>
      </div>

      {!canManage && <p className="text-xs text-secondary">Only project owners can create or revoke browser keys.</p>}
      {canManage && (
        <form onSubmit={onSubmit} className="grid grid-cols-1 md:grid-cols-[1fr_2fr_auto] gap-3 items-start">
          <div>
            <label htmlFor="rum-key-label" className="block text-[10px] uppercase tracking-widest text-secondary mb-1">
              Label
            </label>
            <input
              id="rum-key-label"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="e.g. Marketing site"
              className="w-full bg-surface-variant border border-outline-variant rounded px-3 py-2 text-sm text-white"
            />
          </div>
          <div>
            <label htmlFor="rum-key-origins" className="block text-[10px] uppercase tracking-widest text-secondary mb-1">
              Allowed origins
            </label>
            <input
              id="rum-key-origins"
              value={origins}
              onChange={(e) => setOrigins(e.target.value)}
              placeholder="https://shop.example.com"
              aria-describedby="rum-key-origins-help"
              className="w-full bg-surface-variant border border-outline-variant rounded px-3 py-2 text-sm text-white font-mono"
            />
            <p id="rum-key-origins-help" className="mt-1 text-[11px] text-secondary">
              e.g. https://shop.example.com, separated by commas. Leave empty to accept any site (not recommended).
            </p>
          </div>
          <button
            type="submit"
            disabled={createMutation.isPending}
            className="md:mt-[1.1rem] px-4 py-2 rounded bg-primary text-on-primary text-xs font-bold uppercase tracking-widest disabled:opacity-60"
          >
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
          <p className="text-sm text-white">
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

      <div className="relative overflow-x-auto rounded-lg border border-outline-variant">
        <table className="w-full text-left text-xs">
          <thead className="text-[10px] uppercase tracking-widest text-secondary">
            <tr>
              <th className="p-3">Label</th>
              <th className="p-3">Key</th>
              <th className="p-3">Allowed origins</th>
              <th className="p-3">Last used</th>
              <th className="p-3">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {keys.map((key) => (
              <tr key={key.id} className="border-t border-outline-variant">
                <td className="p-3 text-white">{key.label}</td>
                <td className="p-3 font-mono text-secondary">{key.keyPrefix}…</td>
                <td className="p-3 font-mono text-secondary">
                  {key.allowedOrigins.length > 0 ? key.allowedOrigins.join(', ') : <span className="text-tertiary">Any site</span>}
                </td>
                <td className="p-3 text-secondary">{key.lastUsedAt ? formatDateTime(key.lastUsedAt) : 'Never'}</td>
                <td className="p-3 text-right">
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
                <td colSpan={5} className="p-3 text-secondary">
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
