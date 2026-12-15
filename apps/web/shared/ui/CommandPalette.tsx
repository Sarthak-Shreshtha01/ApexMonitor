'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Clock, FolderGit2, Route, Search, type LucideIcon } from 'lucide-react';
import { useProjectStore } from '@/features/projects/state/project.store';
import { useDashboardStore, type DashboardTimeframe } from '@/features/dashboard/state/dashboard.store';
import { explorerService } from '@/features/metrics/api/explorer.service';
import { ROUTES } from '@/shared/routes/routes';
import { rankCommands, type Command } from './command-search';

export interface PaletteLink {
  name: string;
  href: string;
  icon: LucideIcon;
  keywords?: string;
}

interface Action extends Command {
  icon: LucideIcon;
  run: () => void;
}

const TIMEFRAMES: DashboardTimeframe[] = ['1h', '6h', '24h', '7d'];

/**
 * ⌘K / Ctrl+K: jump to any page, endpoint or project, or change the timeframe. A modal combobox:
 * arrows move, Enter runs, Escape closes and focus returns to where it was.
 */
export function CommandPalette({ links }: { links: PaletteLink[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const projects = useProjectStore((s) => s.projects);
  const projectId = useProjectStore((s) => s.activeProjectId);
  const setActiveProjectId = useProjectStore((s) => s.setActiveProjectId);
  const timeframe = useDashboardStore((s) => s.timeframe);
  const setTimeframe = useDashboardStore((s) => s.setTimeframe);

  const endpoints = useQuery({
    queryKey: ['metrics', 'endpointsCompare', projectId, '7d'],
    queryFn: () => explorerService.endpointsCompare(projectId!, '7d'),
    enabled: open && !!projectId,
    staleTime: 60_000,
  });

  const show = useCallback(() => {
    returnFocus.current = document.activeElement as HTMLElement | null;
    setQuery('');
    setActive(0);
    setOpen(true);
  }, []);
  const close = useCallback(() => {
    setOpen(false);
    returnFocus.current?.focus?.();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (open) close();
        else show();
      }
    };
    const onOpen = () => show();
    window.addEventListener('keydown', onKey);
    window.addEventListener('apex:command-palette', onOpen);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('apex:command-palette', onOpen);
    };
  }, [open, show, close]);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  const actions = useMemo<Action[]>(() => {
    const go = (href: string) => () => {
      router.push(href);
      close();
    };
    return [
      ...links.map((l) => ({ id: `page:${l.href}`, label: l.name, group: 'Page', keywords: l.keywords, icon: l.icon, run: go(l.href) })),
      ...(endpoints.data ?? [])
        .filter((e) => e.current.requests + e.previous.requests > 0)
        .map((e) => ({
          id: `endpoint:${e.method} ${e.endpoint}`,
          label: `${e.method} ${e.endpoint}`,
          group: 'Endpoint',
          icon: Route,
          run: go(ROUTES.dashboard.endpoint(e.method, e.endpoint)),
        })),
      ...projects
        .filter((p) => p.id !== projectId)
        .map((p) => ({
          id: `project:${p.id}`,
          label: `Switch to ${p.name}`,
          group: 'Project',
          keywords: p.name,
          icon: FolderGit2,
          run: () => {
            setActiveProjectId(p.id);
            close();
          },
        })),
      ...TIMEFRAMES.filter((t) => t !== timeframe).map((t) => ({
        id: `timeframe:${t}`,
        label: `Show the last ${t}`,
        group: 'Timeframe',
        keywords: `time range ${t}`,
        icon: Clock,
        run: () => {
          setTimeframe(t);
          close();
        },
      })),
    ];
  }, [links, endpoints.data, projects, projectId, timeframe, router, close, setActiveProjectId, setTimeframe]);

  const results = useMemo(() => rankCommands(query, actions, 40), [query, actions]);
  const current = Math.min(active, Math.max(0, results.length - 1));

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 px-4 pt-[12vh]" onMouseDown={close}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        className="w-full max-w-xl overflow-hidden rounded-xl border border-outline bg-surface shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 border-b border-outline-variant px-4">
          <Search className="h-4 w-4 text-muted" aria-hidden />
          <input
            ref={inputRef}
            role="combobox"
            aria-expanded="true"
            aria-controls="command-results"
            aria-activedescendant={results[current] ? `cmd-${current}` : undefined}
            aria-label="Search pages, endpoints and projects"
            placeholder="Search pages, endpoints and projects…"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActive((current + 1) % Math.max(results.length, 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActive((current - 1 + results.length) % Math.max(results.length, 1));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                results[current]?.run();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                close();
              }
            }}
            className="h-12 flex-1 bg-transparent text-sm text-on-surface placeholder:text-muted focus:outline-none"
          />
          <kbd className="rounded border border-outline px-1.5 py-0.5 text-[10px] text-muted">Esc</kbd>
        </div>
        <ul id="command-results" role="listbox" aria-label="Results" className="max-h-[50vh] overflow-y-auto p-1.5">
          {results.length === 0 ? (
            <li className="px-3 py-6 text-center text-sm text-secondary">
              {endpoints.isFetching ? 'Loading endpoints…' : 'Nothing matches.'}
            </li>
          ) : (
            results.map((r, i) => {
              const Icon = r.icon;
              return (
                <li
                  key={r.id}
                  id={`cmd-${i}`}
                  role="option"
                  aria-selected={i === current}
                  onMouseMove={() => setActive(i)}
                  onClick={() => r.run()}
                  className={`flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-sm ${i === current ? 'bg-surface-container-high text-on-surface' : 'text-on-surface-variant'}`}
                >
                  <Icon className="h-4 w-4 shrink-0 text-muted" aria-hidden />
                  <span className={`min-w-0 flex-1 truncate ${r.group === 'Endpoint' ? 'font-mono text-[13px]' : ''}`}>{r.label}</span>
                  <span className="shrink-0 text-[11px] text-muted">{r.group}</span>
                </li>
              );
            })
          )}
        </ul>
        <div className="flex gap-4 border-t border-outline-variant px-4 py-2 text-[11px] text-muted">
          <span>↑↓ to move</span>
          <span>Enter to open</span>
          <span>⌘K / Ctrl+K anywhere</span>
        </div>
      </div>
    </div>
  );
}

/** Opens the palette from a button (the header's ⌘K hint). */
export function openCommandPalette(): void {
  window.dispatchEvent(new Event('apex:command-palette'));
}
