'use client';

import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { userService } from '@/features/settings/api/user.service';
import { teamService } from '@/features/settings/api/team.service';
import { projectsService, ProjectSummary } from '@/features/projects/api/projects.service';
import { Check, ClipboardCopy, Loader2, Trash2, Users } from 'lucide-react';
import type { ProjectRole } from '@/features/settings/api/team.service';
import { apiErrorMessage } from '@/shared/api/errors';
import { ProjectNameForm } from './ProjectNameForm';
import { BillingOwnerForm } from './BillingOwnerForm';
import { memberLockReason } from '@/features/settings/model/billing-owner';
import { EmailVerificationStatus } from './EmailVerificationStatus';
import { TwoFactorSettings } from './TwoFactorSettings';
import { SessionsSettings } from './SessionsSettings';
import { PendingInvitations } from './PendingInvitations';
import { PageContainer, PageHeader } from '@/shared/ui/Page';

interface SettingsContentProps {
  projectId: string;
  isEditProfileOpen: boolean;
  setIsEditProfileOpen: (open: boolean) => void;
  isAddMemberOpen: boolean;
  setIsAddMemberOpen: (open: boolean) => void;
  editFormData: { name: string; email: string; company: string; jobTitle: string; timezone: string };
  setEditFormData: (data: { name: string; email: string; company: string; jobTitle: string; timezone: string }) => void;
  addMemberFormData: { email: string; role: ProjectRole };
  setAddMemberFormData: (data: { email: string; role: ProjectRole }) => void;
}

export function SettingsContent({
  projectId,
  isEditProfileOpen,
  setIsEditProfileOpen,
  isAddMemberOpen,
  setIsAddMemberOpen,
  editFormData,
  setEditFormData,
  addMemberFormData,
  setAddMemberFormData,
}: SettingsContentProps) {
  const queryClient = useQueryClient();
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [copiedStates, setCopiedStates] = useState<{ [key: string]: boolean }>({});

  // Queries
  const profileQuery = useQuery({
    queryKey: ['userProfile'],
    queryFn: () => userService.getProfile(),
  });

  const projectsQuery = useQuery({
    queryKey: ['projects'],
    queryFn: () => projectsService.listMine(),
  });

  const membersQuery = useQuery({
    queryKey: ['projectMembers', projectId],
    queryFn: () => teamService.listMembers(projectId),
    enabled: !!projectId,
  });

  const currentProject = projectsQuery.data?.find((p: ProjectSummary) => p.id === projectId);
  // Mirror the API's rules so the UI never offers a change it will reject (KI-52).
  const canManageMembers = currentProject?.role === 'owner';
  const ownerCount = membersQuery.data?.filter((m) => m.role === 'owner').length ?? 0;
  const lockReason = (member: { userId: string; role: string }): string | null =>
    memberLockReason(member, { canManage: canManageMembers, ownerCount, billingOwnerId: currentProject?.ownerUserId });

  // Mutations
  const updateProfileMutation = useMutation({
    mutationFn: (data: { name: string; email: string; company: string; jobTitle: string; timezone: string }) =>
      userService.updateProfile(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['userProfile'] });
      setIsEditProfileOpen(false);
      showToast('Profile updated successfully');
    },
    onError: (error: unknown) => {
      showToast(apiErrorMessage(error, 'Failed to update profile.'));
    },
  });

  const addMemberMutation = useMutation({
    // An emailed invitation: the person joins when they accept it, signed in with that address.
    mutationFn: (data: { email: string; role: ProjectRole }) => teamService.invite(projectId, data),
    onSuccess: (invitation) => {
      queryClient.invalidateQueries({ queryKey: ['projectInvitations', projectId] });
      setIsAddMemberOpen(false);
      setAddMemberFormData({ email: '', role: 'developer' });
      showToast(`Invitation sent to ${invitation.email}`);
    },
    onError: (error: unknown) => {
      showToast(apiErrorMessage(error, 'Failed to send the invitation.'));
    },
  });

  const updateRoleMutation = useMutation({
    mutationFn: ({ memberId, role }: { memberId: string; role: ProjectRole }) =>
      teamService.updateMemberRole(projectId, memberId, { role }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['projectMembers', projectId] });
      showToast('Role updated successfully');
    },
    onError: (error: unknown) => {
      showToast(apiErrorMessage(error, 'Failed to update role.'));
    },
  });

  const removeMemberMutation = useMutation({
    mutationFn: (memberId: string) => teamService.removeMember(projectId, memberId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['projectMembers', projectId] });
      showToast('Member removed successfully');
    },
    onError: (error: unknown) => {
      showToast(apiErrorMessage(error, 'Failed to remove member.'));
    },
  });

  const showToast = (message: string) => {
    setToastMessage(message);
    setTimeout(() => setToastMessage(null), 3000);
  };

  const copyToClipboard = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedStates((prev) => ({ ...prev, [id]: true }));
    setTimeout(() => {
      setCopiedStates((prev) => ({ ...prev, [id]: false }));
    }, 2000);
  };

  const handleEditProfileOpen = () => {
    if (profileQuery.data) {
      setEditFormData({
        name: profileQuery.data.name,
        email: profileQuery.data.email,
        company: profileQuery.data.company ?? '',
        jobTitle: profileQuery.data.jobTitle ?? '',
        timezone: profileQuery.data.timezone ?? 'UTC',
      });
    }
    setIsEditProfileOpen(true);
  };

  const handleUpdateProfile = (e: React.FormEvent) => {
    e.preventDefault();
    updateProfileMutation.mutate(editFormData);
  };

  const handleAddMember = (e: React.FormEvent) => {
    e.preventDefault();
    if (addMemberFormData.email.trim()) {
      addMemberMutation.mutate(addMemberFormData);
    }
  };

  return (
    <div className="text-on-background antialiased overflow-x-hidden">
      {/* Toast */}
      {toastMessage && (
        <div className="fixed top-20 left-1/2 transform -translate-x-1/2 z-100">
          <div className="bg-surface-container border border-primary text-primary px-6 py-3 rounded">
            <span className="text-xs font-bold">{toastMessage}</span>
          </div>
        </div>
      )}

      {/* Main Content */}
      <div>
        <PageContainer>
          <PageHeader title="Settings" description="Your profile, this project and who can access it." />

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            {/* Left Column: Profile & Config */}
            <div className="lg:col-span-4 space-y-6 sm:space-y-8">
              {/* User Profile Section */}
              <section className="bg-surface-container p-4 sm:p-6 rounded-lg border border-outline-variant relative overflow-hidden group hover:border-outline transition-colors">
                {profileQuery.isLoading ? (
                  <div className="flex items-center justify-center h-40">
                    <Loader2 className="w-6 h-6 animate-spin text-primary" />
                  </div>
                ) : profileQuery.data ? (
                  <>
                    <div className="flex items-start justify-between mb-6">
                      <div className="h-16 w-16 rounded-lg overflow-hidden border border-outline-variant group-hover:border-primary/50 transition-colors flex items-center justify-center bg-linear-to-br from-primary to-chart-2">
                        <span className="text-2xl font-bold text-on-surface">{profileQuery.data.name.charAt(0).toUpperCase()}</span>
                      </div>
                    </div>
                    <div className="space-y-4">
                      <div>
                        <label className="text-secondary text-xs font-bold block mb-1">Display name</label>
                        <p className="text-lg font-medium">{profileQuery.data.name}</p>
                      </div>
                      <div>
                        <label className="text-secondary text-xs font-bold block mb-1">Email address</label>
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-sm font-mono text-on-surface-variant">{profileQuery.data.email}</p>
                          <EmailVerificationStatus verifiedAt={profileQuery.data.emailVerifiedAt ?? null} />
                        </div>
                      </div>
                      <div>
                        <label className="text-secondary text-xs font-bold block mb-1">Company</label>
                        <p className="text-sm text-on-surface-variant">{profileQuery.data.company || 'Not set'}</p>
                      </div>
                      <div>
                        <label className="text-secondary text-xs font-bold block mb-1">Job title</label>
                        <p className="text-sm text-on-surface-variant">{profileQuery.data.jobTitle || 'Not set'}</p>
                      </div>
                      <div>
                        <label className="text-secondary text-xs font-bold block mb-1">Timezone</label>
                        <p className="text-sm text-on-surface-variant">{profileQuery.data.timezone || 'Not set'}</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={handleEditProfileOpen}
                      className="mt-8 w-full py-2 bg-surface-container-highest hover:bg-outline text-on-surface text-xs font-bold transition-all rounded border border-outline-variant hover:border-outline active:scale-95"
                    >
                      Edit profile
                    </button>
                  </>
                ) : null}
              </section>

              <TwoFactorSettings />
              <SessionsSettings />
            </div>

            {/* Right column: team and project */}
            <div className="lg:col-span-8 space-y-6 sm:space-y-8">
              <section className="bg-surface-container rounded-lg border border-outline-variant flex flex-col">
                <div className="p-4 sm:p-6 border-b border-outline-variant flex flex-wrap gap-3 justify-between items-center">
                  <div>
                    <h3 className="text-base font-semibold tracking-tight">Team</h3>
                    <p className="text-secondary text-xs mt-1">
                      {currentProject ? `Control access for ${currentProject.name}` : 'Loading...'}
                    </p>
                  </div>
                  <button
                    onClick={() => setIsAddMemberOpen(true)}
                    disabled={membersQuery.isLoading || !canManageMembers}
                    title={canManageMembers ? undefined : 'Only project owners can invite people.'}
                    className="flex items-center gap-2 bg-primary hover:bg-primary/90 text-on-primary px-4 py-2 rounded font-bold text-xs transition-all hover:-translate-y-0.5 active:translate-y-0 disabled:opacity-50"
                  >
                    {membersQuery.isLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Users className="w-4 h-4" />}
                    Invite member
                  </button>
                </div>

                {/* Members Table */}
                {membersQuery.isLoading ? (
                  <div className="flex items-center justify-center h-64">
                    <Loader2 className="w-6 h-6 animate-spin text-primary" />
                  </div>
                ) : membersQuery.data && membersQuery.data.length > 0 ? (
                  <>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left">
                        <thead>
                          <tr className="border-b border-outline-variant bg-surface">
                            <th className="px-4 sm:px-6 py-4 text-xs font-bold text-secondary">Member</th>
                            <th className="px-4 sm:px-6 py-4 text-xs font-bold text-secondary">Role</th>
                            <th className="hidden sm:table-cell px-6 py-4 text-xs font-bold text-secondary">Joined</th>
                            <th className="px-6 py-4 text-right"></th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-zinc-800/50">
                          {membersQuery.data &&
                            membersQuery.data.map((member) => (
                              <tr key={member.userId} className="hover:bg-surface-container-high/50 transition-colors group">
                                <td className="px-4 sm:px-6 py-4">
                                  <div className="flex items-center gap-3">
                                    <div className="h-8 w-8 rounded-full bg-linear-to-br from-primary to-chart-2 flex items-center justify-center font-bold text-[10px] text-on-surface border border-outline-variant group-hover:border-primary/50 transition-colors">
                                      {member.name.charAt(0).toUpperCase()}
                                    </div>
                                    <div>
                                      <p className="text-sm font-medium text-on-surface">{member.name}</p>
                                      <p className="text-[11px] text-secondary font-mono break-all">{member.email}</p>
                                    </div>
                                  </div>
                                </td>
                                <td className="px-4 sm:px-6 py-4">
                                  <select
                                    aria-label={`Role for ${member.name}`}
                                    aria-describedby={lockReason(member) ? `member-lock-${member.userId}` : undefined}
                                    value={member.role}
                                    onChange={(e) =>
                                      updateRoleMutation.mutate({
                                        memberId: member.userId,
                                        role: e.target.value as ProjectRole,
                                      })
                                    }
                                    disabled={updateRoleMutation.isPending || !!lockReason(member)}
                                    className="bg-surface-container-lowest border border-outline-variant rounded px-2 py-1.5 text-xs text-on-surface focus:outline-none focus:border-primary cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                                  >
                                    <option value="owner">Owner</option>
                                    <option value="developer">Developer (read-only)</option>
                                  </select>
                                  {lockReason(member) ? (
                                    <p id={`member-lock-${member.userId}`} className="mt-1 text-[11px] text-secondary max-w-56">
                                      {lockReason(member)}
                                    </p>
                                  ) : null}
                                </td>
                                <td className="hidden sm:table-cell px-6 py-4">
                                  <span className="text-xs text-secondary">
                                    {new Date(member.createdAt).toLocaleDateString(undefined, {
                                      month: 'short',
                                      day: 'numeric',
                                      year: 'numeric',
                                    })}
                                  </span>
                                </td>
                                <td className="px-4 sm:px-6 py-4 text-right">
                                  <button
                                    type="button"
                                    aria-label={`Remove ${member.name}`}
                                    aria-describedby={lockReason(member) ? `member-lock-${member.userId}` : undefined}
                                    onClick={() => {
                                      if (window.confirm(`Remove ${member.name} from this project? They lose access immediately.`)) {
                                        removeMemberMutation.mutate(member.userId);
                                      }
                                    }}
                                    disabled={removeMemberMutation.isPending || !!lockReason(member)}
                                    className="text-secondary hover:text-error transition-colors p-1 rounded hover:bg-surface-container-highest disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:text-secondary disabled:hover:bg-transparent"
                                    title={lockReason(member) ?? 'Remove member'}
                                  >
                                    <Trash2 className="w-4 h-4" aria-hidden="true" />
                                  </button>
                                </td>
                              </tr>
                            ))}
                        </tbody>
                      </table>
                    </div>
                    <div className="p-4 border-t border-outline-variant text-center bg-surface/50 text-[11px] text-secondary">
                      {membersQuery.data.length} member{membersQuery.data.length !== 1 ? 's' : ''}
                    </div>
                  </>
                ) : (
                  <div className="flex items-center justify-center h-64">
                    <p className="text-secondary">No members yet. Invite your first team member!</p>
                  </div>
                )}
                {canManageMembers && <PendingInvitations projectId={projectId} onMessage={showToast} />}
              </section>

              {/* Project Configuration Section */}
              <section className="bg-surface-container p-6 rounded-lg border border-outline-variant">
                <h3 className="text-base font-semibold tracking-tight mb-1">Project</h3>
                <p className="text-secondary text-xs mb-5">{currentProject ? `Settings for ${currentProject.name}` : 'Loading...'}</p>
                {projectsQuery.isLoading ? (
                  <div className="flex items-center justify-center h-32">
                    <Loader2 className="w-6 h-6 animate-spin text-primary" />
                  </div>
                ) : currentProject ? (
                  <>
                    <div className="grid gap-5 sm:grid-cols-2">
                      <div className="sm:col-span-2">
                        <ProjectNameForm key={currentProject.id} project={currentProject} />
                      </div>
                      <div className="sm:col-span-2">
                        <BillingOwnerForm
                          key={currentProject.id}
                          project={currentProject}
                          members={membersQuery.data ?? []}
                          me={profileQuery.data?.id}
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <div className="space-y-1">
                          <p className="text-secondary text-xs font-bold">Project ID</p>
                          <div className="bg-surface-container-lowest border border-outline-variant p-3 rounded flex items-center justify-between">
                            <code className="font-mono text-xs text-primary break-all">{currentProject.id}</code>
                            <button
                              type="button"
                              aria-label={copiedStates['projectId'] ? 'Project ID copied' : 'Copy project ID'}
                              onClick={() => {
                                if (currentProject) copyToClipboard(currentProject.id, 'projectId');
                              }}
                              className="text-secondary hover:text-on-surface transition-colors ml-2 shrink-0"
                            >
                              {copiedStates['projectId'] ? (
                                <Check className="w-3.5 h-3.5 text-green-400" />
                              ) : (
                                <ClipboardCopy className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </div>
                        </div>
                      </div>
                      <div className="space-y-1">
                        <p className="text-secondary text-xs font-bold">Plan</p>
                        <p className="text-sm text-on-surface capitalize">{currentProject.plan}</p>
                      </div>
                      <div className="space-y-1">
                        <p className="text-secondary text-xs font-bold">Ingest rate limit</p>
                        <p className="text-sm text-on-surface">{currentProject.rateLimitRpm.toLocaleString('en-US')} requests/min</p>
                      </div>
                    </div>
                  </>
                ) : null}
              </section>
            </div>
          </div>
        </PageContainer>
      </div>

      {/* Edit Profile Modal */}
      {isEditProfileOpen && (
        <div className="fixed inset-0 z-100 flex items-center justify-center bg-black/80 backdrop-blur-sm px-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="edit-profile-title"
            className="bg-surface-container border border-outline-variant p-5 sm:p-8 rounded-lg w-full max-w-md max-h-[90vh] overflow-y-auto"
          >
            <h3 id="edit-profile-title" className="text-xl font-bold mb-2">
              Edit profile
            </h3>
            <p className="text-sm text-secondary mb-6">Your name and contact details, shown to people on your projects.</p>
            <form onSubmit={handleUpdateProfile} className="space-y-4">
              <div>
                <label htmlFor="profile-name" className="block text-xs font-bold text-secondary mb-1">
                  Display name
                </label>
                <input
                  id="profile-name"
                  type="text"
                  value={editFormData.name}
                  onChange={(e) => setEditFormData({ ...editFormData, name: e.target.value })}
                  className="w-full bg-surface border border-outline-variant rounded p-3 text-sm text-on-surface focus:outline-none focus:border-primary"
                  required
                />
              </div>
              <div>
                <label htmlFor="profile-email" className="block text-xs font-bold text-secondary mb-1">
                  Email address
                </label>
                <input
                  id="profile-email"
                  type="email"
                  value={editFormData.email}
                  onChange={(e) => setEditFormData({ ...editFormData, email: e.target.value })}
                  className="w-full bg-surface border border-outline-variant rounded p-3 text-sm text-on-surface focus:outline-none focus:border-primary"
                  required
                />
              </div>
              <div>
                <label htmlFor="profile-company" className="block text-xs font-bold text-secondary mb-1">
                  Company
                </label>
                <input
                  id="profile-company"
                  type="text"
                  value={editFormData.company}
                  onChange={(e) => setEditFormData({ ...editFormData, company: e.target.value })}
                  className="w-full bg-surface border border-outline-variant rounded p-3 text-sm text-on-surface focus:outline-none focus:border-primary"
                />
              </div>
              <div>
                <label htmlFor="profile-job-title" className="block text-xs font-bold text-secondary mb-1">
                  Job title
                </label>
                <input
                  id="profile-job-title"
                  type="text"
                  value={editFormData.jobTitle}
                  onChange={(e) => setEditFormData({ ...editFormData, jobTitle: e.target.value })}
                  className="w-full bg-surface border border-outline-variant rounded p-3 text-sm text-on-surface focus:outline-none focus:border-primary"
                />
              </div>
              <div>
                <label htmlFor="profile-timezone" className="block text-xs font-bold text-secondary mb-1">
                  Timezone
                </label>
                <input
                  id="profile-timezone"
                  type="text"
                  value={editFormData.timezone}
                  onChange={(e) => setEditFormData({ ...editFormData, timezone: e.target.value })}
                  className="w-full bg-surface border border-outline-variant rounded p-3 text-sm text-on-surface focus:outline-none focus:border-primary"
                />
              </div>
              <div className="flex justify-end gap-3 pt-4">
                <button
                  type="button"
                  onClick={() => setIsEditProfileOpen(false)}
                  className="px-4 py-2 text-xs font-bold text-secondary hover:text-on-surface transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={updateProfileMutation.isPending}
                  className="px-4 py-2 bg-primary hover:bg-primary/90 text-on-primary text-xs font-bold rounded disabled:opacity-50"
                >
                  {updateProfileMutation.isPending ? 'Saving…' : 'Save changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Member Modal */}
      {isAddMemberOpen && (
        <div className="fixed inset-0 z-100 flex items-center justify-center bg-black/80 backdrop-blur-sm px-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="add-member-title"
            className="bg-surface-container border border-outline-variant p-8 rounded-lg w-full max-w-md"
          >
            <h3 id="add-member-title" className="text-xl font-bold mb-2">
              Invite a team member
            </h3>
            <p className="text-sm text-secondary mb-6">
              We email them a link. They join when they accept it, signed in (or signed up) with that address. The link expires in 7 days.
            </p>
            <form onSubmit={handleAddMember} className="space-y-4">
              <div>
                <label htmlFor="add-member-email" className="block text-xs font-bold text-secondary mb-1">
                  Email address
                </label>
                <input
                  id="add-member-email"
                  type="email"
                  placeholder="member@example.com"
                  value={addMemberFormData.email}
                  onChange={(e) => setAddMemberFormData({ ...addMemberFormData, email: e.target.value })}
                  className="w-full bg-surface border border-outline-variant rounded p-3 text-sm text-on-surface focus:outline-none focus:border-primary"
                  required
                />
              </div>
              <div>
                <label htmlFor="add-member-role" className="block text-xs font-bold text-secondary mb-1">
                  Role
                </label>
                <select
                  id="add-member-role"
                  value={addMemberFormData.role}
                  onChange={(e) => {
                    const role = e.target.value as ProjectRole;
                    setAddMemberFormData({ ...addMemberFormData, role });
                  }}
                  className="w-full bg-surface border border-outline-variant rounded p-3 text-sm text-on-surface focus:outline-none focus:border-primary"
                >
                  <option value="developer">Developer (read-only)</option>
                  <option value="owner">Owner</option>
                </select>
              </div>
              <div className="flex justify-end gap-3 pt-4">
                <button
                  type="button"
                  onClick={() => setIsAddMemberOpen(false)}
                  className="px-4 py-2 text-xs font-bold text-secondary hover:text-on-surface transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={addMemberMutation.isPending}
                  className="px-4 py-2 bg-primary hover:bg-primary/90 text-on-primary text-xs font-bold rounded disabled:opacity-50"
                >
                  {addMemberMutation.isPending ? 'Sending…' : 'Send invitation'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
