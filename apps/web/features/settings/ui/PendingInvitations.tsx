'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { formatDistanceToNowStrict } from 'date-fns';
import { teamService } from '@/features/settings/api/team.service';
import { apiErrorMessage } from '@/shared/api/errors';

/** Owners: invitations sent but not yet accepted, with revoke. Renders nothing when there are none. */
export function PendingInvitations({ projectId, onMessage }: { projectId: string; onMessage: (m: string) => void }) {
  const queryClient = useQueryClient();
  const invitations = useQuery({
    queryKey: ['projectInvitations', projectId],
    queryFn: () => teamService.listInvitations(projectId),
    enabled: !!projectId,
  });
  const revoke = useMutation({
    mutationFn: (id: number) => teamService.revokeInvitation(projectId, id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['projectInvitations', projectId] });
      onMessage('Invitation revoked');
    },
    onError: (e: unknown) => onMessage(apiErrorMessage(e, 'Failed to revoke the invitation.')),
  });

  if (!invitations.data?.length) return null;
  return (
    <div className="border-t border-outline-variant p-4 sm:p-6" aria-labelledby="pending-invitations">
      <h4 id="pending-invitations" className="text-xs font-bold text-secondary mb-3">
        Pending invitations
      </h4>
      <ul className="space-y-2">
        {invitations.data.map((inv) => (
          <li key={inv.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
            <span className="font-mono text-on-surface-variant break-all">{inv.email}</span>
            <span className="text-xs text-secondary capitalize">{inv.role}</span>
            <span className="text-xs text-secondary">expires in {formatDistanceToNowStrict(new Date(inv.expiresAt))}</span>
            <button
              type="button"
              onClick={() => revoke.mutate(inv.id)}
              disabled={revoke.isPending}
              aria-label={`Revoke the invitation for ${inv.email}`}
              className="ml-auto text-xs font-bold text-error hover:underline disabled:opacity-50"
            >
              Revoke
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
