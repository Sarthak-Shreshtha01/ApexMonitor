'use client';

import { ReactNode, useState, useRef, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { usePathname } from 'next/navigation';
import { 
  Activity, LayoutDashboard, Globe2, Radio, ScrollText, Key, GitBranch,
  Bell, LineChart, CreditCard, Settings, Search, HelpCircle, LogOut, User, Menu, X
} from 'lucide-react';
import { useQuery, useMutation } from '@tanstack/react-query';
import { useProjectStore } from '@/features/projects/state/project.store';
import { useDashboardStore, type DashboardTimeframe } from '@/features/dashboard/state/dashboard.store';
import { userService } from '@/features/settings/api/user.service';
import { apiClient } from '@/shared/api/apiClient';
import { ENDPOINTS } from '@/shared/api/endpoints';
import { useAuthStore } from '@/features/auth/state/auth.store';
import { EXTERNAL_LINKS, logsSearchUrl, ROUTES } from '@/shared/routes/routes';

const TIMEFRAMES: DashboardTimeframe[] = ['1h', '6h', '24h', '7d'];

const NAV_LINKS = [
  { name: 'Overview', href: ROUTES.dashboard.overview, icon: LayoutDashboard },
  { name: 'Web Analytics', href: ROUTES.dashboard.webAnalytics, icon: Globe2 },
  { name: 'Live Traffic', href: ROUTES.dashboard.liveTraffic, icon: Radio },
  { name: 'Logs', href: ROUTES.dashboard.logs, icon: ScrollText },
  { name: 'Traces', href: ROUTES.dashboard.traces, icon: GitBranch },
  { name: 'Keys', href: ROUTES.dashboard.keys, icon: Key },
  { name: 'Alerts', href: ROUTES.dashboard.alerts, icon: Bell },
  { name: 'Insights', href: ROUTES.dashboard.insights, icon: LineChart },
  { name: 'Billing', href: ROUTES.dashboard.billing, icon: CreditCard },
  { name: 'Settings', href: ROUTES.dashboard.settings, icon: Settings },
];

export function AppShell({ children }: { children: ReactNode }) {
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

  return (
    <div className="bg-app text-on-surface font-sans selection:bg-primary/20 min-h-screen">
      {isMobileNavOpen && (
        <button
          type="button"
          aria-label="Close navigation"
          className="fixed inset-0 z-40 bg-black/50 lg:hidden"
          onClick={() => setIsMobileNavOpen(false)}
        />
      )}

      {/* SideNavBar */}
      <aside className={`fixed left-0 top-0 h-full flex flex-col bg-app w-55 border-r border-outline-variant z-50 transition-transform duration-200 ${isMobileNavOpen ? 'translate-x-0' : '-translate-x-full'} lg:translate-x-0`}>
        <div className="p-4 border-b border-outline-variant">
          <div className="flex items-center gap-3">
            <div className="w-7 h-7 rounded-md bg-primary flex items-center justify-center text-on-primary">
              <Activity className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-base font-semibold tracking-tight text-on-surface">ApexMonitor</h1>
              <p className="text-[10px] uppercase tracking-widest text-secondary">Observability</p>
            </div>
          </div>
        </div>
        
        <nav className="flex-1 px-2 py-3 space-y-1">
          {NAV_LINKS.map((link) => {
            const isActive = pathname.startsWith(link.href);
            const Icon = link.icon;
            return (
              <Link
                key={link.name}
                href={link.href}
                aria-current={isActive ? 'page' : undefined}
                className={`flex items-center gap-3 px-3 py-2 text-sm rounded-md transition-colors ${
                  isActive 
                    ? 'bg-surface-container-high text-on-surface border-l-2 border-primary' 
                    : 'text-secondary hover:text-on-surface hover:bg-surface-variant'
                }`}
              >
                <Icon className="w-4 h-4" aria-hidden="true" />
                <span className="tracking-tight">{link.name}</span>
              </Link>
            );
          })}
        </nav>

        <div className="p-3 border-t border-outline-variant">
          <div className="flex items-center gap-3 p-2 rounded-md bg-surface border border-outline-variant">
            <div className="w-7 h-7 rounded-full bg-surface-container-highest flex items-center justify-center text-xs font-bold text-white">
              SS
            </div>
            <div className="overflow-hidden">
              <p className="text-[10px] text-secondary truncate">Made By </p>
              <p className="text-xs font-bold text-primary-foreground truncate">Sarthak Shreshtha</p>
            </div>
          </div>
        </div>
      </aside>

      {/* TopNavBar */}
      <header className="flex items-center justify-between px-3 sm:px-5 lg:ml-55 lg:max-w-[calc(100%-220px)] bg-surface w-full h-14 border-b border-outline-variant sticky top-0 z-30">
        <div className="flex items-center gap-3 sm:gap-6 min-w-0">
          <button
            type="button"
            aria-label={isMobileNavOpen ? 'Close navigation' : 'Open navigation'}
            className="lg:hidden p-1.5 text-secondary hover:text-on-surface hover:bg-surface-container-high rounded-md transition-colors"
            onClick={() => setIsMobileNavOpen((open) => !open)}
          >
            {isMobileNavOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>

          <div className="flex items-center gap-2 min-w-0">
            <label htmlFor="project-switcher" className="text-xs font-medium uppercase tracking-widest text-secondary">Project:</label>
            <div className="flex items-center gap-2 min-w-0">
              <select
                id="project-switcher"
                value={activeProject?.id ?? ''}
                onChange={(event) => setActiveProjectId(event.target.value)}
                disabled={projects.length === 0}
                className="bg-surface-variant border border-outline-variant text-xs font-semibold text-white rounded-md px-2 sm:px-3 py-1 focus:outline-none focus:ring-1 focus:ring-primary disabled:opacity-50 disabled:cursor-not-allowed max-w-44 sm:max-w-[16rem]"
              >
                {projects.length === 0 ? (
                  <option value="">No Projects</option>
                ) : (
                  projects.map((project) => (
                    <option key={project.id} value={project.id}>
                      {project.name}
                    </option>
                  ))
                )}
              </select>
              {activeProject ? (
                <span className="text-[10px] uppercase tracking-widest text-muted">
                  {activeProject.plan} / {activeProject.role}
                </span>
              ) : null}
            </div>
          </div>

          <div className="hidden lg:block h-4 w-px bg-outline-variant"></div>
          <form
            role="search"
            onSubmit={(event) => {
              event.preventDefault();
              router.push(logsSearchUrl(headerSearch.trim()));
            }}
            className="hidden xl:flex items-center bg-surface-variant rounded-md px-3 py-1 border border-outline-variant focus-within:ring-1 focus-within:ring-primary/50 transition-all"
          >
            <Search className="text-secondary w-4 h-4 mr-2" aria-hidden="true" />
            <input
              type="search"
              aria-label="Search logs"
              value={headerSearch}
              onChange={(event) => setHeaderSearch(event.target.value)}
              placeholder="Search logs (endpoint, IP, user agent)"
              className="bg-transparent border-none focus:ring-0 text-xs text-primary-foreground w-56 placeholder:text-muted outline-none"
            />
          </form>
        </div>
        
        <div className="flex items-center gap-2 sm:gap-4">
          {/* Phones get a compact select; wider screens the button group (KI-50). */}
          <select
            aria-label="Timeframe"
            value={timeframe}
            onChange={(event) => setTimeframe(event.target.value as DashboardTimeframe)}
            className="md:hidden bg-surface-variant border border-outline-variant text-xs font-semibold text-white rounded-md px-2 py-1"
          >
            {TIMEFRAMES.map((time) => (
              <option key={time} value={time}>{time}</option>
            ))}
          </select>
          <div role="group" aria-label="Timeframe" className="hidden md:flex items-center gap-1 bg-surface-variant border border-outline-variant rounded-md p-1">
            {TIMEFRAMES.map((time) => (
              <button 
                key={time} 
                type="button"
                aria-pressed={time === timeframe}
                onClick={() => setTimeframe(time)}
                className={`px-3 py-1 text-xs font-medium uppercase tracking-widest transition-colors ${
                  time === timeframe 
                    ? 'bg-surface-container-high text-on-surface border border-outline-variant' 
                    : 'text-secondary hover:text-primary-foreground'
                }`}
              >
                {time}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1 sm:gap-2 ml-1">
            <Link
              href={ROUTES.dashboard.alerts}
              aria-label="Alerts"
              title="Alerts"
              className="p-1.5 text-secondary hover:bg-surface-container-high rounded-md transition-colors"
            >
              <Bell className="w-5 h-5" aria-hidden="true" />
            </Link>
            <a
              href={EXTERNAL_LINKS.docs}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Docs and help"
              title="Docs and help"
              className="hidden sm:inline-flex p-1.5 text-secondary hover:bg-surface-container-high rounded-md transition-colors"
            >
              <HelpCircle className="w-5 h-5" aria-hidden="true" />
            </a>
            {/* User Profile Dropdown */}
            <div className="relative" ref={dropdownRef}>
              <button
                onClick={() => setIsDropdownOpen(!isDropdownOpen)}
                aria-label="Account menu"
                aria-expanded={isDropdownOpen}
                className="w-8 h-8 rounded-full bg-linear-to-br from-primary to-[#ff8a6b] flex items-center justify-center text-xs font-bold text-white hover:ring-2 hover:ring-primary/50 transition-all"
              >
                {userInitial}
              </button>
              {isDropdownOpen && (
                <div className="absolute right-0 mt-2 w-48 bg-surface-container-high border border-outline-variant rounded-md shadow-lg z-50">
                  <div className="p-3 border-b border-outline-variant">
                    <p className="text-xs font-bold text-on-surface">{profileQuery.data?.name || 'User'}</p>
                    <p className="text-[10px] text-secondary truncate">{profileQuery.data?.email || ''}</p>
                  </div>
                  <Link
                    href={ROUTES.dashboard.settings}
                    onClick={() => setIsDropdownOpen(false)}
                    className="flex items-center gap-3 px-4 py-2 text-xs text-secondary hover:text-on-surface hover:bg-surface-variant transition-colors"
                  >
                    <User className="w-4 h-4" />
                    <span>Profile & Settings</span>
                  </Link>
                  <button
                    onClick={() => {
                      logoutMutation.mutate();
                      setIsDropdownOpen(false);
                    }}
                    disabled={logoutMutation.isPending}
                    className="w-full flex items-center gap-3 px-4 py-2 text-xs text-secondary hover:text-red-400 hover:bg-surface-variant transition-colors disabled:opacity-50"
                  >
                    <LogOut className="w-4 h-4" />
                    <span>{logoutMutation.isPending ? 'Signing out...' : 'Sign Out'}</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="lg:ml-55 p-3 sm:p-5 min-h-[calc(100vh-3.5rem)] relative bg-app">
        <div className="absolute inset-0 pointer-events-none opacity-[0.02] grid-blueprint"></div>
        <div className="relative z-10">
          {children}
        </div>
      </main>
    </div>
  );
}