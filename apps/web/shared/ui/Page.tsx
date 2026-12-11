import { ReactNode } from 'react';
import { Sparkline } from './charts/Sparkline';

/**
 * The building blocks every dashboard page uses, so pages look and read the same:
 * a header (title, one-line description, actions), panels, and stat tiles.
 */

export function PageHeader({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold tracking-tight text-on-surface">{title}</h1>
        {description ? <p className="mt-1 text-sm text-secondary max-w-3xl">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div> : null}
    </header>
  );
}

/** The page body: consistent width, padding and vertical rhythm. */
export function PageContainer({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8 space-y-6 ${className}`}>{children}</div>;
}

export function Panel({
  title,
  description,
  actions,
  children,
  className = '',
  bodyClassName = 'p-5',
  id,
}: {
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  id?: string;
}) {
  const headingId = id ? `${id}-heading` : undefined;
  return (
    <section aria-labelledby={headingId} className={`rounded-xl border border-outline-variant bg-surface min-w-0 ${className}`}>
      {title || actions ? (
        <div className="flex flex-wrap items-start justify-between gap-3 px-5 pt-4">
          <div className="min-w-0">
            {title ? (
              <h2 id={headingId} className="text-sm font-semibold text-on-surface">
                {title}
              </h2>
            ) : null}
            {description ? <p className="mt-0.5 text-xs text-secondary">{description}</p> : null}
          </div>
          {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
        </div>
      ) : null}
      <div className={bodyClassName}>{children}</div>
    </section>
  );
}

export type Tone = 'neutral' | 'good' | 'warn' | 'bad' | 'info';

const TONE_TEXT: Record<Tone, string> = {
  neutral: 'text-secondary',
  good: 'text-success',
  warn: 'text-warning',
  bad: 'text-error',
  info: 'text-primary',
};

export function StatCard({
  label,
  value,
  hint,
  tone = 'neutral',
  spark,
  sparkColor,
  valueTone,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  tone?: Tone;
  /** Recent values, oldest first, drawn as a small trend line under the number. */
  spark?: number[];
  sparkColor?: string;
  /** Colours the number itself (e.g. an error rate above its threshold). */
  valueTone?: Tone;
}) {
  return (
    <section aria-label={label} className="rounded-lg border border-outline-variant bg-surface px-4 pt-3.5 pb-3 min-w-0 flex flex-col">
      <p className="text-xs font-medium text-secondary">{label}</p>
      <p
        className={`mt-1.5 text-2xl font-semibold tracking-tight tabular-nums ${valueTone && valueTone !== 'neutral' ? TONE_TEXT[valueTone] : 'text-on-surface'}`}
      >
        {value}
      </p>
      {hint ? <p className={`mt-0.5 text-xs ${TONE_TEXT[tone]}`}>{hint}</p> : null}
      {spark ? <Sparkline values={spark} color={sparkColor} className="mt-auto pt-2" /> : null}
    </section>
  );
}

const BADGE_TONE: Record<Tone, string> = {
  neutral: 'bg-surface-container-high text-on-surface-variant border-outline',
  good: 'bg-success/10 text-success border-success/30',
  warn: 'bg-warning/10 text-warning border-warning/30',
  bad: 'bg-error/10 text-error border-error/30',
  info: 'bg-primary/10 text-primary border-primary/30',
};

export function Badge({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium ${BADGE_TONE[tone]}`}>
      {children}
    </span>
  );
}

/** Buttons: one primary action per view; everything else secondary. */
export const BUTTON = {
  primary:
    'inline-flex items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-on-primary hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed transition-colors',
  secondary:
    'inline-flex items-center justify-center gap-2 rounded-lg border border-outline bg-surface-container px-3 py-2 text-sm font-medium text-on-surface hover:bg-surface-container-high disabled:opacity-50 disabled:cursor-not-allowed transition-colors',
  ghost:
    'inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-medium text-secondary hover:text-on-surface hover:bg-surface-container-high disabled:opacity-50 transition-colors',
  danger:
    'inline-flex items-center justify-center gap-2 rounded-lg border border-error/40 bg-error/10 px-3 py-2 text-sm font-medium text-error hover:bg-error/20 disabled:opacity-50 transition-colors',
} as const;

export const INPUT =
  'w-full rounded-lg border border-outline bg-surface-container px-3 py-2 text-sm text-on-surface placeholder:text-muted focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/30';

export const LABEL = 'block text-sm font-medium text-on-surface-variant mb-1.5';
