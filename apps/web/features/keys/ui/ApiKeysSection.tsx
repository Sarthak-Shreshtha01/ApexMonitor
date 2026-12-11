'use client';

import { FormEvent, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { formatDate, formatDateTime } from '@/shared/format/dates';
import { AlertTriangle, Copy, Eye, EyeOff, Plus, Trash2, X } from 'lucide-react';
import { projectsService } from '@/features/projects/api/projects.service';
import { useProjectStore } from '@/features/projects/state/project.store';
import { useDashboardStore } from '@/features/dashboard/state/dashboard.store';
import { apiErrorMessage } from '@/shared/api/errors';
import { keysService } from '../api/keys.service';

export function ApiKeysSection() {
  const queryClient = useQueryClient();
  const setProjectsInStore = useProjectStore((state) => state.setProjects);
  const activeProjectId = useProjectStore((state) => state.activeProjectId);
  const timeframe = useDashboardStore((state) => state.timeframe);

  const [projectDialogOpen, setProjectDialogOpen] = useState(false);
  const [keyDialogProjectId, setKeyDialogProjectId] = useState<string | null>(null);
  const [showPlaintextFor, setShowPlaintextFor] = useState<number | null>(null);
  const [plaintextMap, setPlaintextMap] = useState<Record<number, string>>({});
  const [projectNameInput, setProjectNameInput] = useState('');
  const [keyLabelInput, setKeyLabelInput] = useState('');

  const projectsQuery = useQuery({
    queryKey: ['projects', 'mine', 'keys-page'],
    queryFn: projectsService.listMine,
  });

  const keysQuery = useQuery({
    queryKey: ['keys', 'list', 'all-projects'],
    queryFn: () => keysService.list(),
  });

  const statsQuery = useQuery({
    queryKey: ['keys', 'stats', activeProjectId ?? 'all', timeframe],
    queryFn: () => keysService.stats(activeProjectId ?? undefined, timeframe),
  });

  const createProjectMutation = useMutation({
    mutationFn: (name: string) => projectsService.create(name),
    onSuccess: async () => {
      // staleTime 0: the cached list (fresh for 30 s by default) doesn't have the new project yet.
      const projects = await queryClient.fetchQuery({
        queryKey: ['projects', 'mine', 'keys-page'],
        queryFn: projectsService.listMine,
        staleTime: 0,
      });
      setProjectsInStore(projects);
      await queryClient.invalidateQueries({ queryKey: ['projects'], exact: true });
      await queryClient.invalidateQueries({ queryKey: ['keys', 'stats'] });
      setProjectDialogOpen(false);
      setProjectNameInput('');
    },
  });

  const createKeyMutation = useMutation({
    mutationFn: (input: { projectId: string; label: string }) => keysService.create(input),
    onSuccess: async (created) => {
      setPlaintextMap((prev) => ({ ...prev, [created.keyId]: created.plaintextKey }));
      setShowPlaintextFor(created.keyId);
      setKeyDialogProjectId(null);
      setKeyLabelInput('');
      await queryClient.invalidateQueries({ queryKey: ['keys', 'list', 'all-projects'] });
      await queryClient.invalidateQueries({ queryKey: ['keys', 'stats'] });
    },
  });

  const revokeKeyMutation = useMutation({
    mutationFn: (input: { keyId: number; projectId: string }) => keysService.revoke(input.keyId, input.projectId),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['keys', 'list', 'all-projects'] });
      await queryClient.invalidateQueries({ queryKey: ['keys', 'stats'] });
    },
  });

  // Revoking is immediate and can't be undone: services using the key start getting 401s.
  const confirmRevoke = (key: { id: number; projectId: string; label: string }) => {
    if (window.confirm(`Revoke "${key.label}"? Services sending with this key are refused immediately. This can't be undone.`)) {
      revokeKeyMutation.mutate({ keyId: key.id, projectId: key.projectId });
    }
  };

  const groupedKeys = useMemo(() => {
    const projects = projectsQuery.data ?? [];
    const keys = keysQuery.data ?? [];

    const grouped = new Map<string, { projectId: string; projectName: string; plan: string; role: string; keys: typeof keys }>();

    for (const project of projects) {
      grouped.set(project.id, {
        projectId: project.id,
        projectName: project.name,
        plan: project.plan,
        role: project.role,
        keys: [],
      });
    }

    for (const key of keys) {
      const existing = grouped.get(key.projectId);
      if (existing) {
        existing.keys.push(key);
      } else {
        grouped.set(key.projectId, {
          projectId: key.projectId,
          projectName: key.projectName,
          plan: 'free',
          role: 'developer',
          keys: [key],
        });
      }
    }

    return Array.from(grouped.values());
  }, [keysQuery.data, projectsQuery.data]);

  const onCreateProject = (event: FormEvent) => {
    event.preventDefault();
    const name = projectNameInput.trim();
    if (!name) return;
    createProjectMutation.mutate(name);
  };

  const onCreateKey = (event: FormEvent) => {
    event.preventDefault();
    if (!keyDialogProjectId) return;

    const label = keyLabelInput.trim();
    if (!label) return;

    createKeyMutation.mutate({ projectId: keyDialogProjectId, label });
  };

  const totalKeys = statsQuery.data?.totalKeys ?? 0;
  const createdInWindow = statsQuery.data?.createdInWindow ?? 0;

  return (
    <section className="space-y-10">
      <div className="flex flex-col gap-4 sm:flex-row sm:justify-between sm:items-end">
        <div className="min-w-0">
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight mb-2">API Keys</h1>
          <p className="text-secondary max-w-xl text-sm">
            Keys your backend services use to send requests to ApexMonitor. Replace a key if it may have leaked.
          </p>
        </div>
        <button
          onClick={() => {
            createProjectMutation.reset();
            setProjectDialogOpen(true);
          }}
          className="border border-outline-variant hover:bg-surface-container-high text-white px-4 py-2 rounded-md text-sm font-semibold flex items-center gap-2 transition-colors"
          type="button"
        >
          <Plus className="w-4 h-4" />
          New project
        </button>
      </div>

      <div className="bg-surface-container border border-outline-variant rounded-md p-4 flex gap-3 items-start">
        <AlertTriangle className="text-tertiary w-4 h-4 mt-0.5 shrink-0" aria-hidden />
        <p className="text-sm text-primary-foreground">
          Ingest keys are secrets: keep them in your server&apos;s environment, never in browser code. A key is shown only once, when you
          create it. For websites, use a browser key below.
        </p>
      </div>

      <div className="space-y-10">
        {projectsQuery.isLoading || keysQuery.isLoading ? <div className="text-secondary text-sm">Loading projects and keys...</div> : null}

        {groupedKeys.map((group) => (
          <section key={group.projectId} className="relative">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between mb-6">
              <div className="flex items-center gap-3 sm:gap-4 min-w-0">
                <h2 className="text-xl font-bold font-mono tracking-tighter uppercase">{group.projectName}</h2>
                <span className="px-2 py-0.5 rounded text-[10px] font-bold border uppercase bg-surface-container-high text-secondary border-outline-variant">
                  {group.plan === 'pro' ? 'Pro' : 'Free'} plan
                </span>
              </div>
              {group.role !== 'owner' ? (
                <p className="text-xs text-secondary">Only project owners can create or revoke keys.</p>
              ) : (
                <button
                  onClick={() => {
                    createKeyMutation.reset();
                    setKeyDialogProjectId(group.projectId);
                  }}
                  className="text-xs font-medium text-secondary hover:text-white flex items-center gap-1.5 transition-colors"
                  type="button"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Generate New Key
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 gap-px bg-outline-variant border border-outline-variant rounded-xl overflow-hidden shadow-2xl shadow-black/40">
              <div className="md:hidden bg-surface-container px-4 py-3 text-[11px] font-bold uppercase tracking-widest text-secondary">
                Key details
              </div>

              <div className="hidden md:grid grid-cols-12 bg-surface-container px-6 py-3 text-[11px] font-bold uppercase tracking-widest text-secondary">
                <div className="col-span-3">Key Name</div>
                <div className="col-span-4">Access Key</div>
                <div className="col-span-2">Created</div>
                <div className="col-span-2">Last Used</div>
                <div className="col-span-1 text-right">Actions</div>
              </div>

              {group.keys.length === 0 ? (
                <div className="bg-surface px-4 sm:px-6 py-5 text-sm text-secondary">No keys yet for this project.</div>
              ) : (
                group.keys.map((key) => {
                  const canReveal = Boolean(plaintextMap[key.id]);
                  const isVisible = showPlaintextFor === key.id && canReveal;
                  const masked = `${key.keyPrefix}••••••••••••`;

                  return (
                    <div key={key.id} className="bg-surface px-4 sm:px-6 py-5 hover:bg-surface-container-low transition-colors group">
                      <div className="md:hidden space-y-4">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <span className="font-semibold text-white block wrap-break-word">{key.label}</span>
                          </div>
                          {group.role === 'owner' && (
                            <button
                              onClick={() => confirmRevoke(key)}
                              disabled={revokeKeyMutation.isPending}
                              aria-label={`Revoke key ${key.label}`}
                              className="text-secondary hover:text-error transition-colors shrink-0"
                              type="button"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>

                        <div className="rounded-lg border border-outline-variant bg-app px-3 py-2">
                          <div className="text-[10px] uppercase tracking-widest text-secondary mb-1">Access Key</div>
                          <div className="flex items-center gap-2 min-w-0">
                            <code className="font-mono text-[11px] text-primary-foreground break-all min-w-0 flex-1">
                              {isVisible ? plaintextMap[key.id] : masked}
                            </code>
                            {canReveal ? (
                              <>
                                <button
                                  onClick={() => setShowPlaintextFor(isVisible ? null : key.id)}
                                  className="p-1.5 hover:bg-surface-container-high rounded text-secondary hover:text-primary transition-colors shrink-0"
                                  type="button"
                                  title="Show or hide the key"
                                  aria-label={isVisible ? 'Hide key' : 'Show key'}
                                >
                                  {isVisible ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                                </button>
                                <button
                                  onClick={async () => {
                                    await navigator.clipboard.writeText(plaintextMap[key.id]);
                                  }}
                                  className="p-1.5 hover:bg-surface-container-high rounded text-secondary hover:text-primary transition-colors shrink-0"
                                  type="button"
                                  title="Copy key"
                                  aria-label="Copy key"
                                >
                                  <Copy className="w-4 h-4" />
                                </button>
                              </>
                            ) : (
                              <span className="text-[10px] text-secondary">Shown only when created</span>
                            )}
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-3 text-xs font-mono text-secondary">
                          <div>
                            <div className="text-[10px] uppercase tracking-widest mb-1">Created</div>
                            <div>{formatDate(key.createdAt)}</div>
                          </div>
                          <div>
                            <div className="text-[10px] uppercase tracking-widest mb-1">Last Used</div>
                            <div>{key.lastUsedAt ? formatDateTime(key.lastUsedAt) : 'Never'}</div>
                          </div>
                        </div>
                      </div>

                      <div className="hidden md:grid grid-cols-12 items-center">
                        <div className="col-span-3">
                          <span className="font-semibold text-white block">{key.label}</span>
                        </div>
                        <div className="col-span-4 flex items-center gap-3">
                          <code className="font-mono text-sm text-primary-foreground bg-app px-3 py-1.5 rounded border border-outline-variant">
                            {isVisible ? plaintextMap[key.id] : masked}
                          </code>
                          {canReveal ? (
                            <>
                              <button
                                onClick={() => setShowPlaintextFor(isVisible ? null : key.id)}
                                className="p-1.5 hover:bg-surface-container-high rounded text-secondary hover:text-primary transition-colors"
                                type="button"
                                title="Show or hide the key"
                                aria-label={isVisible ? 'Hide key' : 'Show key'}
                              >
                                {isVisible ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                              </button>
                              <button
                                onClick={async () => {
                                  await navigator.clipboard.writeText(plaintextMap[key.id]);
                                }}
                                className="p-1.5 hover:bg-surface-container-high rounded text-secondary hover:text-primary transition-colors"
                                type="button"
                                title="Copy key"
                                aria-label="Copy key"
                              >
                                <Copy className="w-4 h-4" />
                              </button>
                            </>
                          ) : (
                            <span className="text-[10px] text-secondary">Shown only when created</span>
                          )}
                        </div>
                        <div className="col-span-2 font-mono text-xs text-secondary">{formatDate(key.createdAt)}</div>
                        <div className="col-span-2 font-mono text-xs text-secondary">
                          {key.lastUsedAt ? formatDateTime(key.lastUsedAt) : 'Never'}
                        </div>
                        <div className="col-span-1 text-right">
                          {group.role === 'owner' && (
                            <button
                              onClick={() => confirmRevoke(key)}
                              disabled={revokeKeyMutation.isPending}
                              aria-label={`Revoke key ${key.label}`}
                              className="text-secondary hover:text-error transition-colors"
                              type="button"
                            >
                              <Trash2 className="w-4 h-4 inline" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </section>
        ))}
      </div>

      <div className="bg-surface-container-low border border-outline-variant rounded-xl p-6 flex flex-col gap-2 sm:flex-row sm:items-baseline sm:gap-6">
        <div className="text-secondary uppercase text-[10px] font-bold tracking-[0.2em]">Active keys</div>
        <div className="text-4xl font-mono font-bold">{totalKeys}</div>
        <p className="text-xs text-secondary">
          Across {groupedKeys.length} project(s). {createdInWindow} created in the last {timeframe}.
        </p>
      </div>

      {projectDialogOpen ? (
        <DialogShell title="Create Project" onClose={() => setProjectDialogOpen(false)}>
          <form onSubmit={onCreateProject} className="space-y-4">
            <div>
              <label htmlFor="project-name" className="block text-xs uppercase tracking-widest text-secondary mb-2">
                Project Name
              </label>
              <input
                id="project-name"
                required
                minLength={2}
                maxLength={100}
                value={projectNameInput}
                onChange={(event) => setProjectNameInput(event.target.value)}
                className="w-full bg-app border border-outline-variant rounded-md px-3 py-2 text-sm outline-none focus:border-primary"
                placeholder="Production-Alpha"
              />
            </div>
            {createProjectMutation.isError ? (
              <p role="alert" className="text-xs text-error">
                {apiErrorMessage(createProjectMutation.error, 'Could not create the project.')}
              </p>
            ) : null}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setProjectDialogOpen(false)}
                className="px-4 py-2 border border-outline-variant rounded-md text-xs uppercase tracking-widest text-secondary"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 bg-primary text-on-primary rounded-md text-xs uppercase tracking-widest font-bold"
                disabled={createProjectMutation.isPending}
              >
                {createProjectMutation.isPending ? 'Creating...' : 'Create Project'}
              </button>
            </div>
          </form>
        </DialogShell>
      ) : null}

      {keyDialogProjectId ? (
        <DialogShell title="Generate API Key" onClose={() => setKeyDialogProjectId(null)}>
          <form onSubmit={onCreateKey} className="space-y-4">
            <div>
              <label htmlFor="key-label" className="block text-xs uppercase tracking-widest text-secondary mb-2">
                Key Label
              </label>
              <input
                id="key-label"
                required
                maxLength={100}
                value={keyLabelInput}
                onChange={(event) => setKeyLabelInput(event.target.value)}
                className="w-full bg-app border border-outline-variant rounded-md px-3 py-2 text-sm outline-none focus:border-primary"
                placeholder="Main Gateway Primary"
              />
            </div>
            {createKeyMutation.isError ? (
              <p role="alert" className="text-xs text-error">
                {apiErrorMessage(createKeyMutation.error, 'Could not create the key.')}
              </p>
            ) : null}
            <div className="text-[11px] text-secondary">
              Project: {projectsQuery.data?.find((project) => project.id === keyDialogProjectId)?.name ?? keyDialogProjectId}
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setKeyDialogProjectId(null)}
                className="px-4 py-2 border border-outline-variant rounded-md text-xs uppercase tracking-widest text-secondary"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 bg-primary text-on-primary rounded-md text-xs uppercase tracking-widest font-bold"
                disabled={createKeyMutation.isPending}
              >
                {createKeyMutation.isPending ? 'Generating...' : 'Generate Key'}
              </button>
            </div>
          </form>
        </DialogShell>
      ) : null}
    </section>
  );
}

function DialogShell({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 bg-black/70 z-50 grid place-items-center p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="dialog-title"
        className="w-full max-w-md bg-surface-container border border-outline-variant rounded-lg p-5"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <h3 id="dialog-title" className="text-lg font-bold text-white">
            {title}
          </h3>
          <button onClick={onClose} className="text-secondary hover:text-white" type="button" aria-label="Close dialog">
            <X className="w-4 h-4" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
