'use client';

import { useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useMutation, useQuery } from '@tanstack/react-query';
import { MailCheck } from 'lucide-react';
import { teamService } from '@/features/settings/api/team.service';
import { userService } from '@/features/settings/api/user.service';
import { projectsService } from '@/features/projects/api/projects.service';
import { useProjectStore } from '@/features/projects/state/project.store';
import { apiErrorMessage } from '@/shared/api/errors';
import { ROUTES } from '@/shared/routes/routes';
import { BUTTON, PageContainer, PageHeader } from '@/shared/ui/Page';

/**
 * `/invite?token=…` from an invitation email. Signed-in only (the dashboard gate sends visitors to
 * sign in or sign up and back here). Shows what the invitation is for, then joins the project.
 */
export function InvitePageClient() {
  const token = useSearchParams().get('token') ?? '';
  const router = useRouter();
  const setProjects = useProjectStore((s) => s.setProjects);
  const setActiveProjectId = useProjectStore((s) => s.setActiveProjectId);
  const [error, setError] = useState('');

  const details = useQuery({
    queryKey: ['invitation', token],
    queryFn: () => teamService.checkInvitation(token),
    enabled: !!token,
    retry: false,
  });
  const profile = useQuery({ queryKey: ['userProfile'], queryFn: () => userService.getProfile() });

  const accept = useMutation({
    mutationFn: () => teamService.acceptInvitation(token),
    onSuccess: async (joined) => {
      setProjects(await projectsService.listMine());
      setActiveProjectId(joined.projectId);
      router.replace(ROUTES.dashboard.overview);
    },
    onError: (e: unknown) => setError(apiErrorMessage(e, 'Could not accept the invitation.')),
  });

  const inv = details.data;
  const wrongAccount = inv && profile.data && inv.email.toLowerCase() !== profile.data.email.toLowerCase();

  return (
    <PageContainer>
      <PageHeader title="Invitation" description="Join a project on ApexMonitor." />
      <section className="max-w-lg rounded-lg border border-outline-variant bg-surface-container p-6 space-y-4" aria-live="polite">
        {!token ? (
          <p className="text-sm text-error">This link has no invitation token. Open the link from the email again.</p>
        ) : details.isLoading ? (
          <p className="text-sm text-secondary">Checking the invitation…</p>
        ) : details.isError || !inv ? (
          <p role="alert" className="text-sm text-error">
            {apiErrorMessage(details.error, 'This invitation is invalid, expired, revoked or already used.')} Ask the project owner to
            invite you again.
          </p>
        ) : (
          <>
            <div className="flex items-start gap-3">
              <MailCheck className="w-6 h-6 text-primary shrink-0" aria-hidden />
              <p className="text-sm">
                <strong>{inv.invitedBy ?? 'A teammate'}</strong> invited <span className="font-mono">{inv.email}</span> to join{' '}
                <strong>{inv.projectName}</strong> as {inv.role === 'owner' ? 'an owner' : 'a developer (read-only)'}.
              </p>
            </div>
            {wrongAccount && (
              <p role="alert" className="text-sm text-error">
                You are signed in as <span className="font-mono">{profile.data!.email}</span>. Sign out and sign in (or sign up) with{' '}
                <span className="font-mono">{inv.email}</span> to accept.
              </p>
            )}
            {error && (
              <p role="alert" className="text-sm text-error">
                {error}
              </p>
            )}
            <div className="flex gap-3">
              <button
                type="button"
                className={BUTTON.primary}
                disabled={!!wrongAccount || accept.isPending}
                onClick={() => accept.mutate()}
              >
                {accept.isPending ? 'Joining…' : `Join ${inv.projectName}`}
              </button>
              <button type="button" className={BUTTON.secondary} onClick={() => router.replace(ROUTES.dashboard.overview)}>
                Not now
              </button>
            </div>
          </>
        )}
      </section>
    </PageContainer>
  );
}
