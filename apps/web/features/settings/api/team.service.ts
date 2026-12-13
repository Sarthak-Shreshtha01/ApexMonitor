import { apiClient } from '@/shared/api/apiClient';
import { ENDPOINTS } from '@/shared/api/endpoints';

/** Mirrors the server's PROJECT_ROLES: owners manage the project, developers can read everything. */
export type ProjectRole = 'owner' | 'developer';

export interface ProjectMember {
  userId: string;
  name: string;
  email: string;
  role: ProjectRole;
  createdAt: string;
}

export interface AddMemberRequest {
  email: string;
  role: ProjectRole;
}

export interface UpdateMemberRoleRequest {
  role: ProjectRole;
}

export interface Invitation {
  id: number;
  email: string;
  role: ProjectRole;
  invitedBy: string | null;
  expiresAt: string;
  createdAt: string;
}

/** What an invitation link is for (shown before accepting). */
export interface InvitationDetails {
  projectName: string;
  email: string;
  role: ProjectRole;
  invitedBy: string | null;
  expiresAt: string;
}

export class TeamService {
  /** Emails an invitation link; the person joins when they accept it (signed in with that address). */
  async invite(projectId: string, data: AddMemberRequest): Promise<Invitation> {
    const response = await apiClient.post<{ invitation: Invitation }>(ENDPOINTS.projects.invitations(projectId), data);
    return response.data.invitation;
  }

  async listInvitations(projectId: string): Promise<Invitation[]> {
    const response = await apiClient.get<{ invitations: Invitation[] }>(ENDPOINTS.projects.invitations(projectId));
    return response.data.invitations;
  }

  async revokeInvitation(projectId: string, invitationId: number): Promise<void> {
    await apiClient.delete(ENDPOINTS.projects.invitation(projectId, invitationId));
  }

  async checkInvitation(token: string): Promise<InvitationDetails> {
    const response = await apiClient.post<{ invitation: InvitationDetails }>(ENDPOINTS.invitations.check, { token });
    return response.data.invitation;
  }

  async acceptInvitation(token: string): Promise<{ projectId: string; projectName: string; role: ProjectRole }> {
    const response = await apiClient.post<{ projectId: string; projectName: string; role: ProjectRole }>(ENDPOINTS.invitations.accept, {
      token,
    });
    return response.data;
  }

  async listMembers(projectId: string): Promise<ProjectMember[]> {
    const response = await apiClient.get<{ members: ProjectMember[] }>(ENDPOINTS.projects.members(projectId));
    return response.data.members;
  }

  async addMember(projectId: string, data: AddMemberRequest): Promise<ProjectMember> {
    const response = await apiClient.post<{ member: ProjectMember }>(ENDPOINTS.projects.addMember(projectId), data);
    return response.data.member;
  }

  async updateMemberRole(projectId: string, memberId: string, data: UpdateMemberRoleRequest): Promise<ProjectMember> {
    const response = await apiClient.patch<{ member: ProjectMember }>(ENDPOINTS.projects.updateMember(projectId, memberId), data);
    return response.data.member;
  }

  async removeMember(projectId: string, memberId: string): Promise<void> {
    await apiClient.delete(ENDPOINTS.projects.removeMember(projectId, memberId));
  }
}

export const teamService = new TeamService();
