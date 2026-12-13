import type { Metadata } from 'next';
import Link from 'next/link';
import { ContactLine, LegalPage } from '@/features/legal/ui/LegalPage';
import { OPERATOR } from '@/features/legal/operator';
import { ROUTES } from '@/shared/routes/routes';

export const metadata: Metadata = {
  title: 'Privacy policy',
  description: 'What this ApexMonitor instance collects, why, and how long it keeps it.',
};

// Every statement here describes what the code does; keep it in step with
// docs/architecture/security.md and shared/constants/retention.ts on the server.
export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy policy">
      <p>
        This ApexMonitor instance is run by {OPERATOR.name}. This page explains what it stores about you, as an account holder, and about
        the visitors and API clients of the sites you monitor with it.
      </p>

      <h2>Your account</h2>
      <ul>
        <li>
          Your email address, name, and a password hash (Argon2id). If you sign in with Google or GitHub, we receive your name and email
          address from them, never your password.
        </li>
        <li>Which projects you belong to and your role in each.</li>
        <li>
          If a project owner invites you: your email address, the project, the role and who invited you, kept as a record with the
          invitation (whether or not you accept it).
        </li>
        <li>
          If you turn on two-factor sign-in: the key your authenticator app uses, stored encrypted, and your recovery codes, stored only as
          one-way hashes.
        </li>
        <li>
          An audit log of security-relevant actions (signing in, creating or revoking keys, changing members, renaming projects), with the
          IP address and browser of the request. It is kept as a security record and is not deleted automatically.
        </li>
        <li>
          If you upgrade, the payment provider (PhonePe) processes the payment. We store the plan, the AutoPay mandate and payment
          references and their status, not your UPI ID, card or bank details.
        </li>
        <li>
          Billing details you enter for invoices (legal name, GSTIN, address, state) and the invoices issued to you. Invoices are tax
          records: they are kept for as long as tax law requires, even after your account is deleted.
        </li>
      </ul>

      <h2>Cookies and browser storage</h2>
      <ul>
        <li>
          One strictly necessary cookie keeps you signed in (an HTTP-only refresh token). There are no advertising or analytics cookies.
        </li>
        <li>The dashboard keeps your selected project and display preferences in your browser&apos;s local storage.</li>
        <li>The browser analytics script you can add to your own site sets no cookies and stores nothing in the visitor&apos;s browser.</li>
      </ul>

      <h2>Data about your users</h2>
      <p>
        For the data you send us, you decide what is collected and are responsible for telling your users. We process it on your behalf.
      </p>
      <ul>
        <li>
          <strong>API request data</strong> (from the server SDKs): method, normalised endpoint, status code, latency, user agent, region,
          and any tags you add. The client IP address is never stored as such: it is replaced by a keyed hash that changes every day and
          differs per project.
        </li>
        <li>
          <strong>Browser analytics</strong>: page path, referrer domain, timing metrics, browser, operating system and device type, and
          country and region when a trusted proxy or CDN provides them. Visitors and sessions are counted with keyed hashes of the IP
          address and user agent that change every day; the IP address itself is not stored.
        </li>
        <li>Please don&apos;t put personal data in tags or custom metadata; they are stored as sent.</li>
      </ul>

      <h2>How long we keep it</h2>
      <ul>
        <li>Request logs: 90 days. Raw browser analytics events: 7 days. Daily visitor counters: 8 days.</li>
        <li>Hourly totals (request counts, latency, page views) contain no per-user data and are kept while your project exists.</li>
        <li>Account and audit data: while your account exists, and audit entries as a security record afterwards.</li>
        <li>Sign-in links and invitations expire (60 minutes to 7 days); the record that one was sent is kept with your account.</li>
      </ul>

      <h2>Who else sees it</h2>
      <p>
        Members of a project see that project&apos;s data. We don&apos;t sell or share data with anyone else, except the payment provider
        for payments, the sign-in provider you choose, the email provider that delivers our emails (sign-in links, invitations, alerts,
        receipts), and the hosting the operator runs this instance on. Webhooks and Slack channels you configure send alert details to the
        addresses you enter.
      </p>

      <h2>Your rights</h2>
      <p>
        You can see and change your profile and project data in the dashboard. To get a copy of your data or have your account deleted,
        contact us; depending on where you live you may have further rights, such as to object or complain to a data protection authority.
        Questions or complaints about how your data is handled go to the contact below, who acts as the grievance officer; we reply within
        30 days.
      </p>
      <ContactLine />
      <p>
        See also the <Link href={ROUTES.legal.terms}>terms of service</Link>.
      </p>
    </LegalPage>
  );
}
