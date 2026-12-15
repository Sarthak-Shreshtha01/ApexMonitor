import { Check } from 'lucide-react';
import Link from 'next/link';
import { ROUTES } from '@/shared/routes/routes';

const SHARED = [
  'Request logs and traces from the Node.js and Python SDKs',
  'Real-user monitoring and Core Web Vitals',
  'Alerts by email, Slack and webhook',
  'Live traffic, insights and 90-day log retention',
  'Team invitations and two-factor sign-in',
];

const PLANS = [
  {
    name: 'Free',
    blurb: 'For side projects and small services.',
    price: '₹0',
    period: 'forever',
    features: ['60,000 ingested requests per minute', ...SHARED],
    cta: 'Get started free',
    featured: false,
  },
  {
    name: 'PRO',
    blurb: 'For production traffic across several services.',
    price: '₹2,999',
    period: 'per 30 days, GST included',
    features: ['600,000 ingested requests per minute (10×)', 'Applies to every project billed to you', ...SHARED],
    cta: 'Start free, upgrade any time',
    featured: true,
  },
];

export function PricingAndCta() {
  return (
    <>
      <section
        id="pricing"
        aria-labelledby="pricing-heading"
        className="py-24 sm:py-32 relative bg-surface border-y border-outline-variant"
      >
        <div className="max-w-5xl mx-auto px-4 sm:px-8">
          <div className="text-center mb-12 sm:mb-16">
            <h2 id="pricing-heading" className="text-3xl sm:text-5xl font-semibold tracking-tight mb-4 text-on-surface">
              Simple pricing
            </h2>
            <p className="text-secondary text-base sm:text-lg max-w-2xl mx-auto">
              Every feature is on both plans. PRO is for teams sending more traffic.
            </p>
          </div>

          <div className="grid gap-6 md:grid-cols-2">
            {PLANS.map((plan) => (
              <div
                key={plan.name}
                className={`rounded-2xl p-6 sm:p-8 border flex flex-col ${plan.featured ? 'border-primary/60 bg-primary/5' : 'border-outline-variant bg-surface-container/40'}`}
              >
                <div className="mb-6">
                  <div className="flex items-center justify-between gap-3">
                    <h3 className="text-lg font-semibold text-on-surface">{plan.name}</h3>
                    {plan.featured ? (
                      <span className="text-[11px] font-semibold text-primary border border-primary/40 rounded-full px-2.5 py-0.5">
                        For growing teams
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-1 text-sm text-secondary">{plan.blurb}</p>
                  <p className="mt-6 flex items-baseline gap-1.5">
                    <span className="text-4xl font-semibold tracking-tight text-on-surface">{plan.price}</span>
                    <span className="text-sm text-secondary">{plan.period}</span>
                  </p>
                </div>
                <ul className="space-y-3 mb-8 grow">
                  {plan.features.map((f) => (
                    <li key={f} className="flex items-start gap-3 text-sm text-on-surface-variant">
                      <Check className="text-primary w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" /> {f}
                    </li>
                  ))}
                </ul>
                <Link
                  href={ROUTES.auth.register}
                  className={`w-full py-3 rounded-lg text-center text-sm font-semibold transition-colors ${plan.featured ? 'bg-primary text-on-primary hover:bg-primary/90' : 'border border-outline-variant text-on-surface hover:bg-surface-container-high'}`}
                >
                  {plan.cta}
                </Link>
              </div>
            ))}
          </div>
          <p className="mt-6 text-center text-xs text-secondary">
            PRO renews by UPI AutoPay and can be cancelled any time; it stays active until the end of the paid period. A GST invoice is
            issued for every payment.
          </p>
        </div>
      </section>

      <section className="py-24 sm:py-32 max-w-5xl mx-auto px-4 sm:px-8 text-center relative overflow-hidden">
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[800px] h-[800px] bg-primary/5 rounded-full blur-[120px] -z-10"></div>
        <h2 className="text-4xl sm:text-5xl font-semibold tracking-tight mb-6 text-on-surface">See your first request in five minutes.</h2>
        <p className="text-lg sm:text-xl text-secondary mb-10 max-w-2xl mx-auto">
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
