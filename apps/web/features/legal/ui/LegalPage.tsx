import type { ReactNode } from 'react';
import { OPERATOR, LEGAL_UPDATED } from '@/features/legal/operator';

export function LegalPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <article className="mx-auto max-w-3xl px-6 py-16 text-on-surface-variant text-sm leading-relaxed [&_h2]:mt-10 [&_h2]:mb-3 [&_h2]:text-lg [&_h2]:font-bold [&_h2]:text-on-surface [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:space-y-2 [&_p]:mb-3 [&_a]:text-primary [&_a]:underline">
      <h1 className="text-3xl font-semibold tracking-tight text-on-surface">{title}</h1>
      <p className="mt-2 text-xs">Last updated {LEGAL_UPDATED}</p>
      {!OPERATOR.configured && (
        <p role="note" className="mt-6 rounded border border-outline-variant/30 bg-surface-container-low p-4 text-xs">
          This instance has not set its operator name and contact (<code>NEXT_PUBLIC_OPERATOR_NAME</code>,{' '}
          <code>NEXT_PUBLIC_OPERATOR_CONTACT</code>). Ask whoever gave you access for them.
        </p>
      )}
      <div className="mt-8">{children}</div>
    </article>
  );
}

export function ContactLine() {
  return OPERATOR.contact ? (
    <p>
      Contact {OPERATOR.name}: {OPERATOR.contact}
    </p>
  ) : (
    <p>To contact us, ask whoever gave you access to this instance.</p>
  );
}
