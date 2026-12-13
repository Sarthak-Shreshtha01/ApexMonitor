import { apiClient } from '@/shared/api/apiClient';
import { ENDPOINTS } from '@/shared/api/endpoints';

export interface MfaStatus {
  enabled: boolean;
  recoveryCodesLeft: number;
}

/** Two-factor sign-in settings for the signed-in user. */
export const mfaService = {
  status: async (): Promise<MfaStatus> => (await apiClient.get<MfaStatus>(ENDPOINTS.auth.mfa)).data,
  /** A new key to add to an authenticator app; it takes effect once `enable` gets a code from it. */
  setup: async (): Promise<{ secret: string; otpauthUri: string }> =>
    (await apiClient.post<{ secret: string; otpauthUri: string }>(ENDPOINTS.auth.mfaSetup)).data,
  enable: async (code: string): Promise<string[]> =>
    (await apiClient.post<{ recoveryCodes: string[] }>(ENDPOINTS.auth.mfaEnable, { code })).data.recoveryCodes,
  disable: async (code: string): Promise<void> => {
    await apiClient.post(ENDPOINTS.auth.mfaDisable, { code });
  },
  newRecoveryCodes: async (code: string): Promise<string[]> =>
    (await apiClient.post<{ recoveryCodes: string[] }>(ENDPOINTS.auth.mfaRecoveryCodes, { code })).data.recoveryCodes,
};
