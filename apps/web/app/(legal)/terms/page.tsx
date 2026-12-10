import type { Metadata } from 'next';
import Link from 'next/link';
import { ContactLine, LegalPage } from '@/features/legal/ui/LegalPage';
import { OPERATOR } from '@/features/legal/operator';
import { ROUTES } from '@/shared/routes/routes';

export const metadata: Metadata = {
  title: 'Terms of service',
  description: 'The terms for using this ApexMonitor instance.',
};

export default function TermsPage() {
  return (
    <LegalPage title="Terms of service">
      <p>
        These terms cover your use of this ApexMonitor instance, run by {`${OPERATOR.name} ("we")`}. By creating an account you accept them.
        ApexMonitor itself is open-source software; its licence covers the code, these terms cover this service.
      </p>

      <h2>Your account</h2>
      <ul>
        <li>
          Keep your password and API keys secret. You are responsible for what is done with your account and keys; revoke a key as soon as
          you think it has leaked.
        </li>
        <li>Project owners decide who joins their projects and what they can do.</li>
      </ul>

      <h2>Your data</h2>
      <ul>
        <li>
          You keep all rights to the data you send. We use it only to run the service for you, as described in the{' '}
          <Link href={ROUTES.legal.privacy}>privacy policy</Link>.
        </li>
        <li>You must have the right to send it, and must tell your own users about the monitoring where the law requires it.</li>
        <li>Data is deleted on the schedule in the privacy policy; export anything you need to keep longer.</li>
      </ul>

      <h2>Acceptable use</h2>
      <ul>
        <li>Don&apos;t send passwords, payment data, health data or other sensitive personal data as telemetry.</li>
        <li>Don&apos;t try to read other customers&apos; data, overload the service, or get around rate limits or plan limits.</li>
        <li>Webhooks must point at systems you are allowed to call.</li>
      </ul>
      <p>We may suspend accounts that break these rules, and will tell you why unless the law prevents it.</p>

      <h2>Plans and payment</h2>
      <p>
        The free plan has the limits shown on the billing page. Paid plans are charged in advance through the payment provider; the price
        and period are shown before you pay.
      </p>

      <h2>Availability and liability</h2>
      <p>
        We aim to keep the service running but don&apos;t guarantee it will be uninterrupted or error-free, or that an alert will always be
        delivered; don&apos;t rely on it as your only safeguard. To the extent the law allows, the service is provided &quot;as is&quot; and
        our liability is limited to the amount you paid us in the 12 months before the claim. Nothing here limits liability that cannot be
        limited by law.
      </p>

      <h2>Changes and ending</h2>
      <p>
        We may change these terms and will show the new date above; material changes will be announced before they apply. You can stop using
        the service at any time and ask us to delete your account.
      </p>
      <ContactLine />
    </LegalPage>
  );
}
