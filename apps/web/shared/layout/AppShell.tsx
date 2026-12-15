'use client';

import { ReactNode, useState, useRef, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { usePathname } from 'next/navigation';
import {
  Activity,
  LayoutDashboard,
  Globe2,
  Radio,
  ScrollText,
  Key,
  Bell,
  LineChart,
  CreditCard,
  Settings,
  Search,
  HelpCircle,
  LogOut,
  User,
  Menu,
  X,
  Route,
  TriangleAlert,
  History,
  Target,
  Microscope,
} from 'lucide-react';
import { useQuery, useMutation } from '@tanstack/react-query';
import { useProjectStore } from '@/features/projects/state/project.store';
import { useDashboardStore, type DashboardTimeframe } from '@/features/dashboard/state/dashboard.store';
import { userService } from '@/features/settings/api/user.service';
import { VerifyEmailBanner } from '@/features/settings/ui/VerifyEmailBanner';
import { apiClient } from '@/shared/api/apiClient';
import { ENDPOINTS } from '@/shared/api/endpoints';
import { useAuthStore } from '@/features/auth/state/auth.store';
import { EXTERNAL_LINKS, logsSearchUrl, ROUTES } from '@/shared/routes/routes';
import { useFiringAlerts } from '@/features/alerts/hooks/useFiringAlerts';
import { CommandPalette, openCommandPalette } from '@/shared/ui/CommandPalette';

const TIMEFRAMES: DashboardTimeframe[] = ['1h', '6h', '24h', '7d'];

interface NavLink {
  name: string;
  href: string;
  icon: typeof Activity;
  /** Other path prefixes that belong to this entry (e.g. a request detail under Logs). */
  also?: string[];
}

const NAV_GROUPS: { label: string; links: NavLink[] }[] = [
  {
    label: 'Monitor',
    links: [
      { name: 'Overview', href: ROUTES.dashboard.overview, icon: LayoutDashboard },
      { name: 'Live traffic', href: ROUTES.dashboard.liveTraffic, icon: Radio },
      { name: 'Endpoints', href: ROUTES.dashboard.endpoints, icon: Route },
      { name: 'Errors', href: ROUTES.dashboard.errors, icon: TriangleAlert },
      { name: 'Logs', href: ROUTES.dashboard.logs, icon: ScrollText, also: ['/requests'] },
      { name: 'Web analytics', href: ROUTES.dashboard.webAnalytics, icon: Globe2 },
    ],
  },
  {
    label: 'Respond',
    links: [
      { name: 'Alerts', href: ROUTES.dashboard.alerts, icon: Bell },
      { name: 'SLOs', href: ROUTES.dashboard.slos, icon: Target },
      { name: 'Insights', href: ROUTES.dashboard.insights, icon: LineChart },
      { name: 'Analysis', href: ROUTES.dashboard.analysis, icon: Microscope },
    ],
  },
  {
    label: 'Configure',
    links: [
      { name: 'Keys', href: ROUTES.dashboard.keys, icon: Key },
      { name: 'Billing', href: ROUTES.dashboard.billing, icon: CreditCard },
      { name: 'Activity', href: ROUTES.dashboard.activity, icon: History },
      { name: 'Settings', href: ROUTES.dashboard.settings, icon: Settings },
    ],
  },
];

const PALETTE_KEYWORDS: Record<string, string> = {
  [ROUTES.dashboard.errors]: '4xx 5xx failures exceptions',
  [ROUTES.dashboard.slos]: 'objectives error budget burn rate reliability',
  [ROUTES.dashboard.webAnalytics]: 'rum vitals lcp speed insights visitors',
  [ROUTES.dashboard.logs]: 'requests search',
  [ROUTES.dashboard.keys]: 'api keys tokens',
  [ROUTES.dashboard.activity]: 'audit log history',
  [ROUTES.dashboard.analysis]: 'incident root cause what changed ai investigate',
  [ROUTES.dashboard.alerts]: 'rules notify remediation rollback',
};
const PALETTE_LINKS = NAV_GROUPS.flatMap((g) =>
  g.links.map((l) => ({ name: l.name, href: l.href, icon: l.icon, keywords: PALETTE_KEYWORDS[l.href] })),
);

/** Pages whose data follows the global timeframe; elsewhere the picker would do nothing. */
const TIMEFRAME_PAGES = [
  ROUTES.dashboard.overview,
  ROUTES.dashboard.endpoints,
  ROUTES.dashboard.errors,
  ROUTES.dashboard.insights,
  ROUTES.dashboard.logs,
  ROUTES.dashboard.webAnalytics,
  ROUTES.dashboard.keys,
];

/**
 * Header status: whether any alert rule of the project is firing. Red with the count when one is,
 * green "All clear" when rules exist and none fire, a prompt to add rules when there are none.
 */
function AlertStatus() {
  const { firing, ruleCount, isLoading, isError } = useFiringAlerts();
  if (isLoading || isError) return null;
  const firingCount = firing.length;
  const [label, title, tone] =
    firingCount > 0
      ? [
          `${firingCount} alert${firingCount === 1 ? '' : 's'} firing`,
          firing.map((r) => r.name).join(', '),
          'border-error/40 bg-error/10 text-error',
        ]
      : ruleCount > 0
        ? ['All clear', `${ruleCount} alert rule${ruleCount === 1 ? '' : 's'}, none firing`, 'border-success/30 bg-success/10 text-success']
        : ['No alerts set', 'No alert rules yet: add one to be notified', 'border-outline text-secondary'];
  return (
    <Link
      href={ROUTES.dashboard.alerts}
      title={title}
      className={`hidden sm:inline-flex items-center gap-2 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors hover:brightness-125 ${tone}`}
    >
      <span
        className={`h-2 w-2 rounded-full ${firingCount > 0 ? 'bg-error animate-pulse' : ruleCount > 0 ? 'bg-success' : 'bg-muted'}`}
        aria-hidden="true"
      />
      {label}
    </Link>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const { firing } = useFiringAlerts();
  const pathname = usePathname();
  const router = useRouter();
  const clearAuth = useAuthStore((state) => state.clearAuth);
  const [headerSearch, setHeaderSearch] = useState('');
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  // The mobile nav is open only on the page where it was opened, so navigating closes it
  // without an effect (derived state instead of setState-in-effect).
  const [mobileNavPath, setMobileNavPath] = useState<string | null>(null);
  const isMobileNavOpen = mobileNavPath === pathname;
  const setIsMobileNavOpen = (next: boolean | ((open: boolean) => boolean)) =>
    setMobileNavPath((current) => {
      const value = typeof next === 'function' ? next(current === pathname) : next;
      return value ? pathname : null;
    });
  const dropdownRef = useRef<HTMLDivElement>(null);

  const projects = useProjectStore((state) => state.projects);
  const clearProjects = useProjectStore((state) => state.clearProjects);
  const activeProjectId = useProjectStore((state) => state.activeProjectId);
  const setActiveProjectId = useProjectStore((state) => state.setActiveProjectId);
  const timeframe = useDashboardStore((state) => state.timeframe);
  const setTimeframe = useDashboardStore((state) => state.setTimeframe);

  const profileQuery = useQuery({
    queryKey: ['userProfile'],
    queryFn: () => userService.getProfile(),
    staleTime: 5 * 60 * 1000, // 5 minutes
  });

  const logoutMutation = useMutation({
    mutationFn: async () => {
      await apiClient.post(ENDPOINTS.auth.logout, {});
    },
    onSuccess: () => {
      clearAuth();
      clearProjects();
      router.push(ROUTES.auth.login);
    },
    onError: () => {
      clearAuth();
      clearProjects();
      router.push(ROUTES.auth.login);
    },
  });

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsDropdownOpen(false);
      }
    }

    function handleEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setMobileNavPath(null);
        setIsDropdownOpen(false);
      }
    }

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, []);

  const activeProject = projects.find((project) => project.id === activeProjectId) ?? projects[0] ?? null;
  const userInitial = profileQuery.data?.name?.charAt(0).toUpperCase() ?? '?';

  const showTimeframe = TIMEFRAME_PAGES.some((page) => pathname.startsWith(page));

  return (
    <div className="bg-app text-on-surface font-sans min-h-screen">
      <CommandPalette links={PALETTE_LINKS} />
      {isMobileNavOpen && (
        <button
          type="button"
          aria-label="Close navigation"
          className="fixed inset-0 z-40 bg-black/60 lg:hidden"
          onClick={() => setIsMobileNavOpen(false)}
        />
      )}

      <aside
        className={`fixed left-0 top-0 h-full flex flex-col bg-surface w-60 border-r border-outline-variant z-50 transition-transform duration-200 ${isMobileNavOpen ? 'translate-x-0' : '-translate-x-full'} lg:translate-x-0`}
      >
        <Link href={ROUTES.dashboard.overview} className="flex items-center gap-2.5 h-14 px-5 border-b border-outline-variant">
          <span className="w-7 h-7 rounded-lg bg-primary flex items-center justify-center text-on-primary">
            <Activity className="w-4 h-4" aria-hidden="true" />
          </span>
          <span className="text-[15px] font-semibold tracking-tight text-on-surface">ApexMonitor</span>
        </Link>

        <nav aria-label="Main" className="flex-1 overflow-y-auto px-3 py-4 space-y-6">
          {NAV_GROUPS.map((group) => (
            <div key={group.label}>
              <p className="px-3 mb-1.5 text-xs font-medium text-muted">{group.label}</p>
              <div className="space-y-0.5">
                {group.links.map((link) => {
                  const isActive = [link.href, ...(link.also ?? [])].some((href) => pathname.startsWith(href));
                  const Icon = link.icon;
                  return (
                    <Link
                      key={link.name}
                      href={link.href}
                      aria-current={isActive ? 'page' : undefined}
                      className={`flex items-center gap-3 px-3 py-2 text-sm rounded-lg transition-colors ${
                        isActive
                          ? 'bg-primary/10 text-on-surface font-medium'
                          : 'text-secondary hover:text-on-surface hover:bg-surface-container-high'
                      }`}
                    >
                      <Icon className={`w-4 h-4 ${isActive ? 'text-primary' : ''}`} aria-hidden="true" />
                      <span>{link.name}</span>
                      {link.href === ROUTES.dashboard.alerts && firing.length > 0 ? (
                        <span
                          className="ml-auto rounded-full bg-error px-1.5 text-[11px] font-semibold leading-5 text-white tabular-nums"
                          aria-label={`${firing.length} firing`}
                        >
                          {firing.length}
                        </span>
                      ) : null}
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className="border-t border-outline-variant p-3">
          <a
            href={EXTERNAL_LINKS.docs}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-3 px-3 py-2 text-sm rounded-lg text-secondary hover:text-on-surface hover:bg-surface-container-high"
          >
            <HelpCircle className="w-4 h-4" aria-hidden="true" />
            <span>Docs and help</span>
          </a>
        </div>
      </aside>

      <header className="sticky top-0 z-30 flex items-center justify-between gap-3 h-14 px-3 sm:px-6 lg:ml-60 bg-app/85 backdrop-blur border-b border-outline-variant">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            aria-label={isMobileNavOpen ? 'Close navigation' : 'Open navigation'}
            className="lg:hidden p-1.5 text-secondary hover:text-on-surface hover:bg-surface-container-high rounded-md transition-colors"
            onClick={() => setIsMobileNavOpen((open) => !open)}
          >
            {isMobileNavOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>

          <label htmlFor="project-switcher" className="sr-only">
            Project
          </label>
          <select
            id="project-switcher"
            value={activeProject?.id ?? ''}
            onChange={(event) => setActiveProjectId(event.target.value)}
            disabled={projects.length === 0}
            className="bg-surface-container border border-outline text-sm font-medium text-on-surface rounded-lg pl-3 pr-8 py-1.5 focus:outline-none focus:ring-2 focus:ring-primary/40 disabled:opacity-50 disabled:cursor-not-allowed max-w-44 sm:max-w-64"
          >
            {projects.length === 0 ? (
              <option value="">No projects</option>
            ) : (
              projects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name}
                </option>
              ))
            )}
          </select>
          {activeProject ? (
            <span
              className={`hidden md:inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium whitespace-nowrap ${
                activeProject.plan === 'pro' ? 'border-primary/40 bg-primary/10 text-primary' : 'border-outline-variant text-secondary'
              }`}
            >
              {activeProject.plan === 'pro' ? 'PRO' : 'Free'}
              <span aria-hidden="true">·</span>
              {activeProject.role === 'owner' ? 'Owner' : 'Read-only'}
            </span>
          ) : null}

          <form
            role="search"
            onSubmit={(event) => {
              event.preventDefault();
              router.push(logsSearchUrl(headerSearch.trim()));
            }}
            className="hidden xl:flex items-center ml-2 bg-surface-container rounded-lg px-3 py-1.5 border border-outline-variant focus-within:border-primary transition-colors"
          >
            <Search className="text-muted w-4 h-4 mr-2" aria-hidden="true" />
            <input
              type="search"
              aria-label="Search logs"
              value={headerSearch}
              onChange={(event) => setHeaderSearch(event.target.value)}
              placeholder="Search logs by endpoint, IP or user agent"
              className="bg-transparent border-none focus:ring-0 text-sm text-on-surface w-72 placeholder:text-muted outline-none"
            />
          </form>
          <button
            type="button"
            onClick={openCommandPalette}
            aria-keyshortcuts="Meta+K Control+K"
            className="hidden md:inline-flex items-center gap-2 ml-2 rounded-lg border border-outline-variant bg-surface-container px-2.5 py-1.5 text-xs text-muted hover:text-on-surface"
          >
            Jump to…{' '}
            <kbd aria-hidden className="rounded border border-outline px-1 text-[10px]">
              ⌘K
            </kbd>
          </button>
        </div>

        <div className="flex items-center gap-2 sm:gap-3">
          {showTimeframe ? (
            <>
              {/* Phones get a compact select; wider screens the button group (KI-50). */}
              <select
                aria-label="Timeframe"
                value={timeframe}
                onChange={(event) => setTimeframe(event.target.value as DashboardTimeframe)}
                className="md:hidden bg-surface-container border border-outline text-sm text-on-surface rounded-lg px-2 py-1.5"
              >
                {TIMEFRAMES.map((time) => (
                  <option key={time} value={time}>
                    Last {time}
                  </option>
                ))}
              </select>
              <div
                role="group"
                aria-label="Timeframe"
                className="hidden md:flex items-center gap-0.5 bg-surface-container border border-outline-variant rounded-lg p-0.5"
              >
                {TIMEFRAMES.map((time) => (
                  <button
                    key={time}
                    type="button"
                    aria-pressed={time === timeframe}
                    onClick={() => setTimeframe(time)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                      time === timeframe ? 'bg-surface-container-highest text-on-surface' : 'text-secondary hover:text-on-surface'
                    }`}
                  >
                    {time}
                  </button>
                ))}
              </div>
            </>
          ) : null}

          <AlertStatus />

          <div className="relative" ref={dropdownRef}>
            <button
              onClick={() => setIsDropdownOpen(!isDropdownOpen)}
              aria-label="Account menu"
              aria-expanded={isDropdownOpen}
              className="w-8 h-8 rounded-full bg-primary/15 border border-primary/40 flex items-center justify-center text-xs font-semibold text-primary hover:bg-primary/25 transition-colors"
            >
              {userInitial}
            </button>
            {isDropdownOpen && (
              <div className="absolute right-0 mt-2 w-60 bg-surface-container border border-outline rounded-xl shadow-xl shadow-black/40 z-50 overflow-hidden">
                <div className="px-4 py-3 border-b border-outline-variant">
                  <p className="text-sm font-medium text-on-surface truncate">{profileQuery.data?.name || 'User'}</p>
                  <p className="text-xs text-secondary truncate">{profileQuery.data?.email || ''}</p>
                </div>
                <Link
                  href={ROUTES.dashboard.settings}
                  onClick={() => setIsDropdownOpen(false)}
                  className="flex items-center gap-3 px-4 py-2.5 text-sm text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high transition-colors"
                >
                  <User className="w-4 h-4" aria-hidden="true" />
                  <span>Profile & settings</span>
                </Link>
                <button
                  onClick={() => {
                    logoutMutation.mutate();
                    setIsDropdownOpen(false);
                  }}
                  disabled={logoutMutation.isPending}
                  className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-on-surface-variant hover:text-error hover:bg-surface-container-high transition-colors disabled:opacity-50"
                >
                  <LogOut className="w-4 h-4" aria-hidden="true" />
                  <span>{logoutMutation.isPending ? 'Signing out…' : 'Sign out'}</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      <main className="lg:ml-60 min-h-[calc(100vh-3.5rem)]">
        {profileQuery.data && !profileQuery.data.emailVerifiedAt ? <VerifyEmailBanner email={profileQuery.data.email} /> : null}
        {children}
      </main>
    </div>
  );
}
