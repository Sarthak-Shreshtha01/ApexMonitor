import { apiClient } from '@/shared/api/apiClient';
import { ENDPOINTS } from '@/shared/api/endpoints';

export interface ProjectSummary {
  id: string;
  name: string;
  ownerUserId: string;
  role: string;
  plan: string;
  /** End of the paid period while on Pro, else null. */
  planExpiresAt: string | null;
  rateLimitRpm: number;
  logRetentionDays: number;
  createdAt: string;
  updatedAt: string;
}

export const projectsService = {
  async listMine(): Promise<ProjectSummary[]> {
    const response = await apiClient.get<{ projects: ProjectSummary[] }>(ENDPOINTS.projects.listMine);
    return response.data.projects;
  },

  async create(name: string): Promise<ProjectSummary> {
    const response = await apiClient.post<{ project: ProjectSummary }>(ENDPOINTS.projects.create, { name });
    return response.data.project;
  },

  /** Owners only. */
  async rename(projectId: string, name: string): Promise<ProjectSummary> {
    const response = await apiClient.patch<{ project: ProjectSummary }>(ENDPOINTS.projects.project(projectId), { name });
    return response.data.project;
  },

  /** Owners only: bill the project to another owner (if you pay for it) or to yourself (KI-7). */
  async changeBillingOwner(projectId: string, userId: string): Promise<ProjectSummary> {
    const response = await apiClient.put<{ project: ProjectSummary }>(ENDPOINTS.projects.billingOwner(projectId), { userId });
    return response.data.project;
  },
};
