import { apiClient } from '@/shared/api/apiClient';
import { ENDPOINTS } from '@/shared/api/endpoints';

export interface ApiKeyItem {
  id: number;
  projectId: string;
  projectName: string;
  label: string;
  keyPrefix: string;
  maskedKey: string;
  createdAt: string;
  lastUsedAt: string | null;
}

interface ListKeysResponse {
  keys: ApiKeyItem[];
}

interface CreateKeyResponse {
  message: string;
  keyId: number;
  keyPrefix: string;
  plaintextKey: string;
  label: string;
  projectId: string;
}

export interface KeysStatsResponse {
  timeframe: '1h' | '6h' | '24h' | '7d' | '30d';
  projectScopeCount: number;
  criticalProjects: number;
  totalKeys: number;
  createdInWindow: number;
  createdLast24h: number;
  usedInWindow: number;
  staleKeys: number;
  healthyRate: number;
}

/** A browser (RUM) key as listed: never the key itself, only its prefix. */
export interface RumKeyItem {
  id: number;
  label: string;
  keyPrefix: string;
  allowedOrigins: string[];
  createdAt: string;
  lastUsedAt: string | null;
}

export const keysService = {
  async list(projectId?: string): Promise<ApiKeyItem[]> {
    const response = await apiClient.get<ListKeysResponse>(ENDPOINTS.keys.list, {
      params: projectId ? { projectId } : undefined,
    });

    return response.data.keys;
  },

  async create(input: { projectId: string; label: string }): Promise<CreateKeyResponse> {
    const response = await apiClient.post<CreateKeyResponse>(ENDPOINTS.keys.create, input);
    return response.data;
  },

  async stats(projectId?: string, timeframe: '1h' | '6h' | '24h' | '7d' | '30d' = '24h'): Promise<KeysStatsResponse> {
    const response = await apiClient.get<KeysStatsResponse>(ENDPOINTS.keys.stats, {
      params: {
        timeframe,
        ...(projectId ? { projectId } : {}),
      },
    });

    return response.data;
  },

  async revoke(keyId: number, projectId: string): Promise<void> {
    await apiClient.delete(ENDPOINTS.keys.revoke(keyId), {
      params: { projectId },
    });
  },

  async listRum(projectId: string): Promise<RumKeyItem[]> {
    const response = await apiClient.get<{ keys: RumKeyItem[] }>(ENDPOINTS.keys.rumList, { params: { projectId } });
    return response.data.keys;
  },

  /** Returns the plaintext key. It is shown once and can't be retrieved again. */
  async createRum(input: { projectId: string; label: string; allowedOrigins: string[] }): Promise<string> {
    const response = await apiClient.post<{ key: string }>(ENDPOINTS.keys.rumCreate, input);
    return response.data.key;
  },

  async revokeRum(keyId: number, projectId: string): Promise<void> {
    await apiClient.delete(ENDPOINTS.keys.rumRevoke(keyId), { params: { projectId } });
  },
};
