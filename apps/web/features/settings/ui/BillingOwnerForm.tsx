'use client';

import { FormEvent, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { projectsService, type ProjectSummary } from '@/features/projects/api/projects.service';
import type { ProjectMember } from '@/features/settings/api/team.service';
import { useProjectStore } from '@/features/projects/state/project.store';
import { billingOwnerChoices } from '@/features/settings/model/billing-owner';
import { apiErrorMessage } from '@/shared/api/errors';

/** Who pays for the project: its plan and limits are the payer's (KI-7). */
export function BillingOwnerForm({ project, members, me }: { project: ProjectSummary; members: ProjectMember[]; me: string | undefined }) {
  const queryClient = useQueryClient();
  const { projects, setProjects } = useProjectStore();
  const payer = members.find((m) => m.userId === project.ownerUserId);
  const choices = billingOwnerChoices(project, members, me);
  const [target, setTarget] = useState(project.ownerUserId);
  const [saved, setSaved] = useState('');

  const change = useMutation({
    mutationFn: () => projectsService.changeBillingOwner(project.id, target),
    onSuccess: async (updated) => {
      const name = members.find((m) => m.userId === updated.ownerUserId)?.name ?? 'the new owner';
      setSaved(`Now billed to ${updated.ownerUserId === me ? 'you' : name}. The project is on ${updated.plan.toUpperCase()}.`);
      // The header's plan chip reads the store; the pages read the queries.
      setProjects(projects.map((p) => (p.id === updated.id ? { ...p, ...updated } : p)));
      await queryClient.invalidateQueries({ queryKey: ['projects'] });
    },
  });

  const payerLabel = payer ? `${payer.name}${payer.userId === me ? ' (you)' : ''}` : 'Loading…';

  if (choices.length === 0) {
    return (
      <div className="space-y-1">
        <p className="text-secondary text-xs font-bold">Billed to</p>
        <p className="text-sm text-on-surface">{payerLabel}</p>
        <p className="text-[11px] text-secondary">
          {project.role === 'owner'
            ? 'The project uses this person’s plan. Make another member an owner to move it.'
            : 'The project uses this person’s plan and limits.'}
        </p>
      </div>
    );
  }

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (target === project.ownerUserId || change.isPending) return;
    change.mutate();
  };

  return (
    <form onSubmit={onSubmit} className="space-y-1">
      <label htmlFor="billing-owner-select" className="text-secondary text-xs font-bold">
        Billed to
      </label>
      <div className="flex gap-2">
        <select
          id="billing-owner-select"
          value={target}
          onChange={(e) => {
            setTarget(e.target.value);
            setSaved('');
            change.reset();
          }}
          aria-describedby="billing-owner-help"
          className="min-w-0 flex-1 bg-surface-container-lowest border border-outline-variant rounded px-3 py-2 text-sm text-on-surface focus:outline-none focus:border-primary"
        >
          {choices.map((m) => (
            <option key={m.userId} value={m.userId}>
              {m.name}
              {m.userId === me ? ' (you)' : ''}
            </option>
          ))}
        </select>
        <button
          type="submit"
          disabled={target === project.ownerUserId || change.isPending}
          className="px-3 py-2 rounded bg-primary text-on-primary text-xs font-bold disabled:opacity-40"
        >
          {change.isPending ? 'Moving…' : 'Move billing'}
        </button>
      </div>
      <p id="billing-owner-help" role={change.isError || saved ? 'status' : undefined} className="text-[11px] text-secondary">
        {change.isError ? (
          <span className="text-error">{apiErrorMessage(change.error, 'Could not move billing.')}</span>
        ) : (
          saved ||
          (project.ownerUserId === me
            ? 'You pay for this project. Move it to another owner and it uses their plan and limits from now on.'
            : `${payerLabel} pays for this project. You can move it onto your own plan.`)
        )}
      </p>
    </form>
  );
}
