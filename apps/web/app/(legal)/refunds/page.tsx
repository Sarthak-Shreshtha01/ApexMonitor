import type { Metadata } from 'next';
import Link from 'next/link';
import { ContactLine, LegalPage } from '@/features/legal/ui/LegalPage';
import { ROUTES } from '@/shared/routes/routes';

export const metadata: Metadata = {
  title: 'Cancellation and refunds',
  description: 'How to cancel a paid plan on this ApexMonitor instance, and when payments are refunded.',
};

// Keep in step with the billing code: cancelling stops renewals and keeps the plan to the end of the
// paid period (apps/server/src/modules/billing/autopay.service.ts). Refunds are made by hand.
export default function RefundsPage() {
  return (
    <LegalPage title="Cancellation and refunds">
      <p>
        ApexMonitor is a software service: nothing is shipped, and a paid plan starts as soon as the payment succeeds. The full terms are in
        the <Link href={ROUTES.legal.terms}>terms of service</Link>.
      </p>

      <h2>Cancelling</h2>
      <ul>
        <li>Cancel UPI AutoPay at any time on the billing page, or revoke the mandate in your UPI app.</li>
        <li>No further payment is taken after you cancel. A renewal already announced by a pre-debit notice is stopped too.</li>
        <li>Your paid plan stays active until the end of the period you already paid for, then your account returns to the free plan.</li>
      </ul>

      <h2>Refunds</h2>
      <ul>
        <li>The period you are in is not refunded, in whole or in part, when you cancel or stop using the service.</li>
        <li>
          If you were charged by mistake (for example twice for the same period, or after you cancelled), contact us within 30 days with the
          invoice number. We refund the extra charge to the original payment method; it usually reaches you within 5–7 working days of our
          confirmation, depending on your bank.
        </li>
        <li>If we end the service or a paid feature before the end of a period you paid for, we refund the unused part of that period.</li>
      </ul>

      <h2>Failed payments</h2>
      <p>
        If a renewal fails, nothing is charged. We try again once a day up to three times and email you each time; you keep the paid plan
        until the end of the period already paid for.
      </p>

      <ContactLine />
    </LegalPage>
  );
}
