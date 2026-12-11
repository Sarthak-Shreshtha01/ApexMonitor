import { Check } from 'lucide-react';
import Link from 'next/link';
import { ROUTES } from '@/shared/routes/routes';

export function PricingAndCta() {
  return (
    <>
      <section id="pricing" aria-labelledby="pricing-heading" className="py-32 relative bg-surface border-y border-outline-variant">
        <div className="max-w-3xl mx-auto px-8">
          <div className="text-center mb-16">
            <h2 id="pricing-heading" className="text-5xl font-semibold mb-4 text-on-surface">
              Pricing
            </h2>
            <p className="text-secondary text-lg">
              ApexMonitor is free while it&apos;s in beta. Paid plans will be announced before anything changes.
            </p>
          </div>

          <div className="bg-surface-container/40 rounded-3xl p-10 border border-primary/40 flex flex-col">
            <div className="mb-8">
              <h3 className="text-secondary text-xs font-bold mb-2">Free during beta</h3>
              <div className="flex items-baseline gap-1">
                <span className="text-5xl font-semibold text-on-surface">$0</span>
              </div>
            </div>
            <ul className="space-y-4 mb-12 flex-grow">
              {[
                'Request logs from the Node.js and Python SDKs',
                'Real-user monitoring with the browser SDK',
                'Up to 60,000 ingested requests per minute per project',
                'Alert rules with webhook notifications',
                'Live traffic view and team members per project',
              ].map((f) => (
                <li key={f} className="flex items-center gap-3 text-sm text-primary-foreground">
                  <Check className="text-primary w-5 h-5 shrink-0" /> {f}
                </li>
              ))}
            </ul>
            <Link
              href={ROUTES.auth.register}
              className="w-full py-4 rounded-xl bg-primary text-center font-bold text-on-primary hover:bg-primary/90 transition-all"
            >
              Get started free
            </Link>
          </div>
        </div>
      </section>

      <section className="py-40 max-w-5xl mx-auto px-8 text-center relative overflow-hidden">
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[800px] h-[800px] bg-primary/5 rounded-full blur-[120px] -z-10"></div>
        <h2 className="text-4xl sm:text-5xl font-semibold tracking-tight mb-6 text-on-surface">See your first request in five minutes.</h2>
        <p className="text-xl text-secondary mb-12 max-w-2xl mx-auto">
          Create a free account, paste one snippet into your API, and the dashboard fills in by itself.
        </p>
        <div className="flex justify-center gap-6">
          <Link
            href={ROUTES.auth.register}
            className="bg-primary text-on-primary px-8 py-4 rounded-xl text-lg font-semibold transition-colors hover:bg-primary/90"
          >
            Create a free account
          </Link>
        </div>
      </section>
    </>
  );
}
