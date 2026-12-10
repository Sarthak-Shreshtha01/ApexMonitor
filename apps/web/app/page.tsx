import type { Metadata } from 'next';
import { HeroSection } from '@/features/marketing/ui/HeroSection';
import { FeaturesSection } from '@/features/marketing/ui/FeaturesSection';
import { AiInsightsSection } from '@/features/marketing/ui/AiInsightsSection';
import { PricingAndCta } from '@/features/marketing/ui/PricingAndCta';
import { Footer } from '@/shared/layout/Footer';
import { PublicNavbar } from '@/shared/layout/PublicNavbar';

export const metadata: Metadata = {
  title: { absolute: 'ApexMonitor: self-hostable API and web monitoring' },
  description:
    'ApexMonitor: request metrics, browser performance (RUM), logs, anomaly insights and alerts for your APIs and web apps, on your own infrastructure.',
};

export default function MarketingLandingPage() {
  return (
    <div className="bg-surface text-on-surface overflow-x-hidden relative min-h-screen">
      <PublicNavbar />
      <main className="relative">
        <HeroSection />
        <FeaturesSection />
        <AiInsightsSection />
        <PricingAndCta />
      </main>
      <Footer />
    </div>
  );
}
