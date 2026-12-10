'use client';

import { FormEvent, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { projectsService, type ProjectSummary } from '@/features/projects/api/projects.service';
import { useProjectStore } from '@/features/projects/state/project.store';
import { apiErrorMessage } from '@/shared/api/errors';

const MIN = 2;
const MAX = 100;

/** The project name: editable by owners, read-only for everyone else. */
export function ProjectNameForm({ project }: { project: ProjectSummary }) {
  const queryClient = useQueryClient();
  const { projects, setProjects } = useProjectStore();
  const [draft, setDraft] = useState(project.name);
  const [saved, setSaved] = useState(false);
  const trimmed = draft.trim();
  const tooShort = trimmed.length < MIN;
  const unchanged = trimmed === project.name;

  const rename = useMutation({
    mutationFn: () => projectsService.rename(project.id, trimmed),
    onSuccess: async (updated) => {
      // The header's project switcher reads the store; the pages read the queries.
      setProjects(projects.map((p) => (p.id === updated.id ? { ...p, name: updated.name } : p)));
      await queryClient.invalidateQueries({ queryKey: ['projects'] });
      setDraft(updated.name);
      setSaved(true);
    },
  });

  if (project.role !== 'owner') {
    return (
      <div className="space-y-1">
        <p className="text-zinc-400 text-[10px] uppercase font-bold tracking-widest">Project Name</p>
        <p className="text-sm text-white">{project.name}</p>
        <p className="text-[11px] text-secondary">Only owners can rename the project.</p>
      </div>
    );
  }

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (tooShort || unchanged || rename.isPending) return;
    rename.mutate();
  };

  return (
    <form onSubmit={onSubmit} className="space-y-1">
      <label htmlFor="project-name-input" className="text-zinc-400 text-[10px] uppercase font-bold tracking-widest">
        Project Name
      </label>
      <div className="flex gap-2">
        <input
          id="project-name-input"
          value={draft}
          maxLength={MAX}
          onChange={(event) => {
            setDraft(event.target.value);
            setSaved(false);
            rename.reset();
          }}
          aria-invalid={tooShort}
          aria-describedby="project-name-help"
          className="min-w-0 flex-1 bg-black border border-zinc-700 rounded px-3 py-2 text-sm text-white focus:outline-none focus:border-primary"
        />
        <button
          type="submit"
          disabled={tooShort || unchanged || rename.isPending}
          className="px-3 py-2 rounded bg-primary text-on-primary text-xs font-bold uppercase tracking-widest disabled:opacity-40"
        >
          {rename.isPending ? 'Saving…' : 'Rename'}
        </button>
      </div>
      <p id="project-name-help" role={rename.isError || saved ? 'status' : undefined} className="text-[11px] text-secondary">
        {rename.isError ? (
          <span className="text-error">{apiErrorMessage(rename.error, 'Could not rename the project.')}</span>
        ) : saved ? (
          'Renamed.'
        ) : tooShort ? (
          `At least ${MIN} characters.`
        ) : (
          'Shown to everyone on the project.'
        )}
      </p>
    </form>
  );
}
