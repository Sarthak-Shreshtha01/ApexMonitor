import { apiClient, refreshAccessToken } from '@/shared/api/apiClient';
import { ENDPOINTS } from '@/shared/api/endpoints';

export interface LoginDto {
  email: string;
  password: string;
}

export interface RegisterDto {
  name: string;
  email: string;
  password: string;
  company?: string;
  jobTitle?: string;
  timezone?: string;
}

/** Session responses carry only the access token; the refresh token is an httpOnly cookie. */
export interface AuthResponse {
  accessToken: string;
  user?: {
    id: string;
    email: string;
    name: string;
  };
}

/** A correct password (or OAuth sign-in) with two-factor on: send a code with this token. */
export interface MfaChallenge {
  mfaRequired: true;
  mfaToken: string;
}

export const isMfaChallenge = (r: object): r is MfaChallenge => 'mfaRequired' in r && (r as MfaChallenge).mfaRequired === true;

export interface RefreshResponse {
  accessToken: string;
}

export type OAuthProvider = 'google' | 'github';

export const authService = {
  /** OAuth providers the server is configured for; only these get a sign-in button. */
  oauthProviders: async (): Promise<OAuthProvider[]> => {
    const response = await apiClient.get<{ providers: OAuthProvider[] }>(ENDPOINTS.auth.oauthProviders);
    return response.data.providers;
  },
  oauthStartUrl: (provider: OAuthProvider, mode: 'login' | 'register'): string => {
    const baseUrl = process.env.NEXT_PUBLIC_API_URL || '';
    return `${baseUrl}${ENDPOINTS.auth.oauthStart(provider, mode)}`;
  },
  /** Swaps the one-time code from the OAuth redirect for session tokens. */
  exchangeOAuthCode: async (code: string): Promise<RefreshResponse | MfaChallenge> => {
    const response = await apiClient.post<RefreshResponse | MfaChallenge>(ENDPOINTS.auth.oauthExchange, { code });
    return response.data;
  },
  login: async (data: LoginDto): Promise<AuthResponse | MfaChallenge> => {
    const response = await apiClient.post<AuthResponse | MfaChallenge>(ENDPOINTS.auth.login, data);
    return response.data;
  },
  /** Second step: an authenticator code or a recovery code. */
  completeMfaLogin: async (mfaToken: string, code: string): Promise<AuthResponse> => {
    const response = await apiClient.post<AuthResponse>(ENDPOINTS.auth.loginMfa, { mfaToken, code });
    return response.data;
  },
  register: async (data: RegisterDto): Promise<AuthResponse> => {
    const response = await apiClient.post<AuthResponse>(ENDPOINTS.auth.register, data);
    return response.data;
  },
  /** New access token from the httpOnly refresh cookie (see apiClient.refreshAccessToken). */
  refresh: async (): Promise<{ accessToken: string }> => ({ accessToken: await refreshAccessToken() }),
  /** Always resolves the same way, whether or not the email has an account. */
  forgotPassword: async (email: string): Promise<void> => {
    await apiClient.post(ENDPOINTS.auth.forgotPassword, { email });
  },
  isResetLinkValid: async (token: string): Promise<boolean> => {
    const response = await apiClient.post<{ valid: boolean }>(ENDPOINTS.auth.resetPasswordCheck, { token });
    return response.data.valid;
  },
  resetPassword: async (token: string, password: string): Promise<void> => {
    await apiClient.post(ENDPOINTS.auth.resetPassword, { token, password });
  },
  verifyEmail: async (token: string): Promise<void> => {
    await apiClient.post(ENDPOINTS.auth.verifyEmail, { token });
  },
  /** Signed in: email a new verification link. */
  sendVerification: async (): Promise<{ alreadyVerified: boolean; sent: boolean }> => {
    const response = await apiClient.post<{ alreadyVerified: boolean; sent: boolean }>(ENDPOINTS.auth.sendVerification);
    return response.data;
  },
  logout: async (): Promise<void> => {
    await apiClient.post(ENDPOINTS.auth.logout);
  },
};
