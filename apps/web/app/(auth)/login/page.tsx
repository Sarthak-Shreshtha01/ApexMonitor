'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Activity, Mail, Unlock } from 'lucide-react';
import { authService, isMfaChallenge } from '@/features/auth/api/auth.service';
import { MfaCodeStep } from '@/features/auth/ui/MfaCodeStep';
import { useAuthStore } from '@/features/auth/state/auth.store';
import { projectsService } from '@/features/projects/api/projects.service';
import { useProjectStore } from '@/features/projects/state/project.store';
import { ROUTES } from '@/shared/routes/routes';
import { OAuthButtons } from '@/features/auth/ui/OAuthButtons';
import { apiErrorMessage } from '@/shared/api/errors';
import { nextPathFromSearch } from '@/shared/routes/session-gate';
import { useLocationSearch } from '@/shared/routes/useLocationSearch';

export default function LoginPage() {
  const router = useRouter();
  const setAccessToken = useAuthStore((state) => state.setAccessToken);
  const setProjects = useProjectStore((s) => s.setProjects);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  /** Set when the password was right and two-factor is on: the second step is showing. */
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const search = useLocationSearch();
  const invited = /[?&]next=%2Finvite/.test(search);

  const finishSignIn = async (accessToken: string) => {
    setAccessToken(accessToken);
    const projects = await projectsService.listMine();
    setProjects(projects);
    // Back to the page that sent the user here (?next=), if it is a safe dashboard path.
    router.push(nextPathFromSearch(window.location.search));
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    setError('');

    try {
      // The API sets the refresh token as an httpOnly cookie; only the access token is kept, in memory.
      const result = await authService.login({ email, password });
      if (isMfaChallenge(result)) {
        setMfaToken(result.mfaToken);
        return;
      }
      await finishSignIn(result.accessToken);
    } catch (error: unknown) {
      setError(apiErrorMessage(error, 'Invalid email or password.'));
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <main className="relative z-10 w-full max-w-md px-4 sm:px-6">
      <div className="flex flex-col items-center mb-10">
        <div className="w-12 h-12 bg-primary rounded-xl flex items-center justify-center mb-6 group transition-all duration-300">
          <Activity className="text-on-primary w-6 h-6 font-bold" />
        </div>
        <h1 className="text-2xl font-extrabold text-on-surface mb-2">ApexMonitor</h1>
        <p className="text-sm font-medium text-secondary">Sign in to your dashboard</p>
      </div>

      <div className="bg-surface-container/70 backdrop-blur-xl border border-outline-variant/30 rounded-2xl p-5 sm:p-8 shadow-2xl relative overflow-hidden">
        <div className="absolute -top-12 -right-12 w-24 h-24 bg-primary/10 blur-3xl rounded-full"></div>

        <header className="mb-8">
          <h2 className="text-xl font-bold text-on-surface tracking-tight">{mfaToken ? 'Two-factor sign-in' : 'Sign In'}</h2>
          <p className="text-sm text-secondary mt-1">
            {mfaToken
              ? 'One more step to confirm it is you'
              : invited
                ? 'Sign in (or sign up) with the address the invitation was sent to'
                : 'Access your telemetry dashboard'}
          </p>
        </header>

        {error && <div className="mb-6 p-3 bg-error/10 border border-error/30 rounded-lg text-error text-sm font-medium">{error}</div>}

        {mfaToken ? (
          <MfaCodeStep
            mfaToken={mfaToken}
            onDone={(accessToken) => void finishSignIn(accessToken).catch((e: unknown) => setError(apiErrorMessage(e, 'Sign-in failed.')))}
            onRestart={() => {
              setMfaToken(null);
              setPassword('');
            }}
          />
        ) : (
          <form onSubmit={handleLogin} className="space-y-6">
            <div className="space-y-2">
              <label htmlFor="login-email" className="text-xs text-on-surface-variant font-semibold px-1">
                Email Address
              </label>
              <div className="relative group">
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                  <Mail className="w-5 h-5 text-secondary group-focus-within:text-primary transition-colors" />
                </div>
                <input
                  id="login-email"
                  autoComplete="email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  className="w-full bg-surface-container-lowest border border-outline-variant/30 rounded-lg py-3 pl-10 pr-4 text-on-surface placeholder:text-muted focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary transition-all text-sm"
                  placeholder="you@company.com"
                />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex justify-between items-center px-1">
                <label htmlFor="login-password" className="text-xs text-on-surface-variant font-semibold">
                  Password
                </label>
                <Link href={ROUTES.auth.forgotPassword} className="text-xs font-semibold text-primary hover:underline underline-offset-4">
                  Forgot password?
                </Link>
              </div>
              <div className="relative group">
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                  <Unlock className="w-5 h-5 text-secondary group-focus-within:text-primary transition-colors" />
                </div>
                <input
                  id="login-password"
                  autoComplete="current-password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  className="w-full bg-surface-container-lowest border border-outline-variant/30 rounded-lg py-3 pl-10 pr-4 text-on-surface placeholder:text-muted focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary transition-all text-sm"
                  placeholder="••••••••"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={isLoading}
              className="w-full py-4 bg-primary hover:bg-primary/90 text-on-primary font-bold rounded-lg hover:scale-[0.98] transition-all duration-200 text-sm disabled:opacity-70 disabled:hover:scale-100"
            >
              {isLoading ? 'Authenticating...' : 'Sign In'}
            </button>

            <OAuthButtons mode="login" />
          </form>
        )}

        <footer className="mt-8 text-center">
          <p className="text-sm text-secondary">
            Don&apos;t have an account?{' '}
            <Link
              href={`${ROUTES.auth.register}${search}`}
              className="text-primary font-semibold hover:underline decoration-primary/30 underline-offset-4"
            >
              Sign up
            </Link>
          </p>
        </footer>
      </div>
    </main>
  );
}
