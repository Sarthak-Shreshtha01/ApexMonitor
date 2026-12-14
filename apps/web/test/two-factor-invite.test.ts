import { describe, expect, it } from 'vitest';
import { isMfaChallenge } from '@/features/auth/api/auth.service';
import { ENDPOINTS } from '@/shared/api/endpoints';
import { safeNextPath } from '@/shared/routes/session-gate';
import { ROUTES } from '@/shared/routes/routes';

describe('two-factor sign-in and invitations', () => {
  it('tells a challenge from a session', () => {
    expect(isMfaChallenge({ mfaRequired: true, mfaToken: 't' })).toBe(true);
    expect(isMfaChallenge({ accessToken: 'a' })).toBe(false);
    expect(isMfaChallenge({ mfaRequired: false })).toBe(false);
  });

  it('an invitation link survives the trip through sign-in', () => {
    expect(safeNextPath(`${ROUTES.dashboard.invite}?token=abc_DEF-123`)).toBe('/invite?token=abc_DEF-123');
  });

  it('endpoints match the server', () => {
    expect(ENDPOINTS.auth.loginMfa).toBe('/api/v1/auth/login/2fa');
    expect(ENDPOINTS.projects.invitation('p1', 7)).toBe('/api/v1/projects/p1/invitations/7');
    expect(ENDPOINTS.invitations.accept).toBe('/api/v1/invitations/accept');
    expect(ENDPOINTS.auth.sessions).toBe('/api/v1/auth/sessions');
    expect(ENDPOINTS.auth.session('ses_1')).toBe('/api/v1/auth/sessions/ses_1');
    expect(ENDPOINTS.auth.sessionsRevokeOthers).toBe('/api/v1/auth/sessions/revoke-others');
  });
});
