'use client';

import { useQuery } from '@tanstack/react-query';
import { authService, type OAuthProvider } from '@/features/auth/api/auth.service';

const LABELS: Record<OAuthProvider, string> = { google: 'Google', github: 'GitHub' };

/**
 * "Continue with …" links for the OAuth providers the server has configured. Renders nothing when
 * none are (or the list can't be loaded), so there are never buttons that can't work.
 */
export function OAuthButtons({ mode }: { mode: 'login' | 'register' }) {
  const providersQuery = useQuery({
    queryKey: ['auth', 'oauth-providers'],
    queryFn: authService.oauthProviders,
    staleTime: 5 * 60_000,
    retry: false,
  });
  const providers = providersQuery.data ?? [];
  if (providers.length === 0) return null;

  return (
    <div className="pt-2 space-y-3">
      <div className="flex items-center gap-3">
        <div className="h-px bg-outline-variant/30 flex-1" />
        <span className="text-[10px] uppercase tracking-widest text-outline-variant">or</span>
        <div className="h-px bg-outline-variant/30 flex-1" />
      </div>
      <div className={`grid grid-cols-1 gap-3 ${providers.length > 1 ? 'sm:grid-cols-2' : ''}`}>
        {providers.map((provider) => (
          <a
            key={provider}
            href={authService.oauthStartUrl(provider, mode)}
            className="py-3 px-4 border border-outline-variant/20 rounded-lg text-sm font-semibold text-center text-on-surface bg-surface-container-lowest hover:border-primary/60 transition-colors"
          >
            Continue with {LABELS[provider]}
          </a>
        ))}
      </div>
    </div>
  );
}
