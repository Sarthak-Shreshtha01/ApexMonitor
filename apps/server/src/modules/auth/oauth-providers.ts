export type OAuthProvider = 'google' | 'github';

type OAuthEnv = Partial<
  Record<
    | 'GOOGLE_CLIENT_ID'
    | 'GOOGLE_CLIENT_SECRET'
    | 'GOOGLE_REDIRECT_URI'
    | 'GITHUB_CLIENT_ID'
    | 'GITHUB_CLIENT_SECRET'
    | 'GITHUB_REDIRECT_URI',
    string | undefined
  >
>;

/**
 * Providers that can complete a sign-in: client id, secret and redirect URI all set.
 * The dashboard shows a sign-in button only for these.
 */
export function configuredOAuthProviders(env: OAuthEnv): OAuthProvider[] {
  const providers: OAuthProvider[] = [];
  if (env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.GOOGLE_REDIRECT_URI) providers.push('google');
  if (env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET && env.GITHUB_REDIRECT_URI) providers.push('github');
  return providers;
}
