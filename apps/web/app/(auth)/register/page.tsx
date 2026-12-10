'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Activity, Eye, EyeOff, ArrowRight } from 'lucide-react';
import { authService } from '@/features/auth/api/auth.service';
import { useAuthStore } from '@/features/auth/state/auth.store';
import { projectsService } from '@/features/projects/api/projects.service';
import { useProjectStore } from '@/features/projects/state/project.store';
import { ROUTES } from '@/shared/routes/routes';
import { apiErrorMessage, apiFieldErrors } from '@/shared/api/errors';

export default function RegisterPage() {
  const router = useRouter();
  const setAccessToken = useAuthStore((state) => state.setAccessToken);
  const setProjects = useProjectStore((s) => s.setProjects);

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [company, setCompany] = useState('');
  const [jobTitle, setJobTitle] = useState('');
  const [timezone, setTimezone] = useState('UTC');
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');

  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    setError('');
    setFieldErrors({});

    try {
      const { accessToken } = await authService.register({
        name: fullName,
        email,
        password,
        company: company || undefined,
        jobTitle: jobTitle || undefined,
        timezone: timezone || undefined,
      });
      setAccessToken(accessToken);

      const projects = await projectsService.listMine();
      setProjects(projects);

      router.push(ROUTES.dashboard.overview);
    } catch (error: unknown) {
      // Field problems go next to the field; anything else goes in the banner (KI-47).
      const fields = apiFieldErrors(error);
      setFieldErrors(fields);
      setError(Object.keys(fields).length > 0 ? 'Please fix the highlighted fields.' : apiErrorMessage(error, 'Failed to create account.'));
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <main className="grow flex items-center justify-center p-4 sm:p-6 relative z-10 w-full">
      <div className="w-full max-w-xl grow">
        
        <div className="flex flex-col items-center mb-10">
          <div className="w-12 h-12 bg-surface-container-highest rounded-xl flex items-center justify-center border border-outline-variant/30 drop-shadow-[0_0_8px_rgba(255,69,0,0.4)] mb-6">
            <Activity className="text-primary w-7 h-7" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-on-surface mb-2">ApexMonitor</h1>
          <p className="text-on-surface-variant text-sm font-medium tracking-wide">OBSERVATORY ACCESS</p>
        </div>

        <div className="bg-surface-container/70 backdrop-blur-xl border border-outline-variant/20 rounded-2xl p-5 sm:p-8 md:p-10 shadow-2xl">
          
          {error && (
            <div role="alert" className="mb-6 p-3 bg-error/10 border border-error/30 rounded-lg text-error text-sm font-medium">
              {error}
            </div>
          )}

          <form onSubmit={handleRegister} className="space-y-5">
            <div>
              <label htmlFor="register-name" className="block text-[11px] font-bold uppercase tracking-widest text-on-surface-variant mb-2 ml-1">Full Name</label>
              <input 
                type="text"
                id="register-name"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                required
                minLength={2}
                maxLength={100}
                aria-invalid={!!fieldErrors.name}
                aria-describedby={fieldErrors.name ? 'register-name-error' : undefined}
                className="w-full bg-surface-container-lowest border border-outline-variant/20 rounded-lg px-4 py-3 text-on-surface placeholder:text-outline-variant focus:outline-none focus:ring-2 focus:ring-primary/10 focus:border-primary transition-all text-sm" 
                placeholder="John Doe" 
              />
              <FieldError id="register-name-error" message={fieldErrors.name} />
            </div>

            <div>
              <label htmlFor="register-email" className="block text-[11px] font-bold uppercase tracking-widest text-on-surface-variant mb-2 ml-1">Work Email</label>
              <input 
                type="email"
                id="register-email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                aria-invalid={!!fieldErrors.email}
                aria-describedby={fieldErrors.email ? 'register-email-error' : undefined}
                className="w-full bg-surface-container-lowest border border-outline-variant/20 rounded-lg px-4 py-3 text-on-surface placeholder:text-outline-variant focus:outline-none focus:ring-2 focus:ring-primary/10 focus:border-primary transition-all text-sm" 
                placeholder="name@company.com" 
              />
              <FieldError id="register-email-error" message={fieldErrors.email} />
            </div>

            <div>
              <label htmlFor="register-password" className="block text-[11px] font-bold uppercase tracking-widest text-on-surface-variant mb-2 ml-1">Password</label>
              <div className="relative">
                <input 
                  type={showPassword ? "text" : "password"}
                  id="register-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  minLength={8}
                  maxLength={100}
                  aria-invalid={!!fieldErrors.password}
                  aria-describedby={fieldErrors.password ? 'register-password-error register-password-hint' : 'register-password-hint'}
                  className="w-full bg-surface-container-lowest border border-outline-variant/20 rounded-lg px-4 py-3 text-on-surface placeholder:text-outline-variant focus:outline-none focus:ring-2 focus:ring-primary/10 focus:border-primary transition-all text-sm pr-12" 
                  placeholder="••••••••" 
                />
                <button 
                  type="button" 
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  aria-pressed={showPassword}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-outline-variant hover:text-on-surface transition-colors focus:outline-none"
                >
                  {showPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                </button>
              </div>
              <p id="register-password-hint" className="mt-1 ml-1 text-[11px] text-on-surface-variant">At least 8 characters.</p>
              <FieldError id="register-password-error" message={fieldErrors.password} />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <div>
              <label htmlFor="register-company" className="block text-[11px] font-bold uppercase tracking-widest text-on-surface-variant mb-2 ml-1">Company</label>
              <input
                type="text"
                id="register-company"
                maxLength={120}
                aria-invalid={!!fieldErrors.company}
                aria-describedby={fieldErrors.company ? 'register-company-error' : undefined}
                value={company}
                onChange={(e) => setCompany(e.target.value)}
                className="w-full bg-surface-container-lowest border border-outline-variant/20 rounded-lg px-4 py-3 text-on-surface placeholder:text-outline-variant focus:outline-none focus:ring-2 focus:ring-primary/10 focus:border-primary transition-all text-sm"
                placeholder="Acme Inc."
              />
              <FieldError id="register-company-error" message={fieldErrors.company} />
            </div>

            <div>
              <label htmlFor="register-job-title" className="block text-[11px] font-bold uppercase tracking-widest text-on-surface-variant mb-2 ml-1">Job Title</label>
              <input
                type="text"
                id="register-job-title"
                maxLength={120}
                aria-invalid={!!fieldErrors.jobTitle}
                aria-describedby={fieldErrors.jobTitle ? 'register-job-title-error' : undefined}
                value={jobTitle}
                onChange={(e) => setJobTitle(e.target.value)}
                className="w-full bg-surface-container-lowest border border-outline-variant/20 rounded-lg px-4 py-3 text-on-surface placeholder:text-outline-variant focus:outline-none focus:ring-2 focus:ring-primary/10 focus:border-primary transition-all text-sm"
                placeholder="Engineering Manager"
              />
              <FieldError id="register-job-title-error" message={fieldErrors.jobTitle} />
            </div>

            <div className="md:col-span-2">
              <label htmlFor="register-timezone" className="block text-[11px] font-bold uppercase tracking-widest text-on-surface-variant mb-2 ml-1">Timezone</label>
              <input
                type="text"
                id="register-timezone"
                maxLength={64}
                aria-invalid={!!fieldErrors.timezone}
                aria-describedby={fieldErrors.timezone ? 'register-timezone-error' : undefined}
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                className="w-full bg-surface-container-lowest border border-outline-variant/20 rounded-lg px-4 py-3 text-on-surface placeholder:text-outline-variant focus:outline-none focus:ring-2 focus:ring-primary/10 focus:border-primary transition-all text-sm"
                placeholder="Asia/Kolkata"
              />
              <FieldError id="register-timezone-error" message={fieldErrors.timezone} />
            </div>
            </div>

            <div className="pt-4">
              <button 
                type="submit" 
                disabled={isLoading}
                className="w-full bg-linear-to-r from-primary-container to-primary hover:from-primary hover:to-primary-fixed text-on-primary font-bold py-3.5 rounded-lg transition-all duration-200 transform active:scale-[0.98] shadow-[0_0_20px_-5px_rgba(255,69,0,0.4)] flex items-center justify-center gap-2 disabled:opacity-70 disabled:active:scale-100"
              >
                <span>{isLoading ? 'Creating...' : 'Create Account'}</span>
                <ArrowRight className="w-5 h-5" />
              </button>
            </div>

            <div className="pt-2 space-y-3">
              <div className="flex items-center gap-3">
                <div className="h-px bg-outline-variant/30 flex-1" />
                <span className="text-[10px] uppercase tracking-widest text-outline-variant">or continue with</span>
                <div className="h-px bg-outline-variant/30 flex-1" />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  disabled
                  aria-disabled="true"
                  title="OAuth sign-up is coming soon"
                  className="py-3 px-4 border border-outline-variant/20 rounded-lg text-sm font-semibold text-on-surface/50 bg-surface-container-lowest/60 cursor-not-allowed"
                >
                  Google (soon)
                </button>
                <button
                  type="button"
                  disabled
                  aria-disabled="true"
                  title="OAuth sign-up is coming soon"
                  className="py-3 px-4 border border-outline-variant/20 rounded-lg text-sm font-semibold text-on-surface/50 bg-surface-container-lowest/60 cursor-not-allowed"
                >
                  GitHub (soon)
                </button>
              </div>
            </div>
          </form>

          <div className="mt-8 text-center">
            <p className="text-[12px] text-on-surface-variant leading-relaxed">
              By signing up, you agree to our{' '}
              <Link href={ROUTES.legal.terms} className="text-primary hover:underline font-medium transition-all">Terms of Service</Link>{' '}
              and{' '}
              <Link href={ROUTES.legal.privacy} className="text-primary hover:underline font-medium transition-all">Privacy Policy</Link>.
            </p>
          </div>
        </div>

        <div className="mt-8 text-center">
          <p className="text-sm text-on-surface-variant">
            Already have an account?{' '}
            <Link href={ROUTES.auth.login} className="text-primary font-semibold hover:text-primary-container transition-colors ml-1">
              Log in
            </Link>
          </p>
        </div>
      </div>
    </main>
  );
}

function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return (
    <p id={id} className="mt-1 ml-1 text-xs text-error">
      {message}
    </p>
  );
}
