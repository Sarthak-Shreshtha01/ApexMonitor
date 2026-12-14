import { apiClient } from '@/shared/api/apiClient';
import { ENDPOINTS } from '@/shared/api/endpoints';

export interface SignedInSession {
  id: string;
  /** "Chrome on macOS", from the browser that signed in. */
  device: string;
  createdAt: string;
  lastUsedAt: string;
  /** This browser. */
  current: boolean;
}

/** Where the signed-in user is signed in, and signing those devices out. */
export const sessionsService = {
  list: async (): Promise<SignedInSession[]> =>
    (await apiClient.get<{ sessions: SignedInSession[] }>(ENDPOINTS.auth.sessions)).data.sessions,
  signOut: async (sessionId: string): Promise<void> => {
    await apiClient.delete(ENDPOINTS.auth.session(sessionId));
  },
  /** Every session except this browser's; returns how many ended. */
  signOutOthers: async (): Promise<number> => (await apiClient.post<{ ended: number }>(ENDPOINTS.auth.sessionsRevokeOthers)).data.ended,
};
