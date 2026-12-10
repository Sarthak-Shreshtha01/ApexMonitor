import { describe, expect, it } from 'vitest';
import { configuredOAuthProviders } from '@modules/auth/oauth-providers';

// KI-48: sign-in buttons are shown only for providers that can actually complete a sign-in.
describe('configuredOAuthProviders', () => {
  const google = { GOOGLE_CLIENT_ID: 'g', GOOGLE_CLIENT_SECRET: 'gs', GOOGLE_REDIRECT_URI: 'https://api/cb/google' };
  const github = { GITHUB_CLIENT_ID: 'h', GITHUB_CLIENT_SECRET: 'hs', GITHUB_REDIRECT_URI: 'https://api/cb/github' };

  it('lists a provider only when its client id, secret and redirect URI are all set', () => {
    expect(configuredOAuthProviders({})).toEqual([]);
    expect(configuredOAuthProviders(google)).toEqual(['google']);
    expect(configuredOAuthProviders({ ...google, ...github })).toEqual(['google', 'github']);
    expect(configuredOAuthProviders({ ...google, GOOGLE_CLIENT_SECRET: undefined })).toEqual([]);
    expect(configuredOAuthProviders({ ...github, GITHUB_REDIRECT_URI: '' })).toEqual([]);
  });
});
