'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Check } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { userService } from '@/features/settings/api/user.service';
import { apiErrorMessage } from '@/shared/api/errors';
import { formatDate } from '@/shared/format/dates';
import { ROUTES } from '@/shared/routes/routes';
import { BUTTON, Badge, INPUT, LABEL, Panel } from '@/shared/ui/Page';
import { BillingProfile, billingService, formatRupees, subscriptionStatus } from '../api/billing.service';

const TONE_BADGE = { good: 'Active', warn: 'Action needed', bad: 'Payment failed', neutral: '' } as const;

/** PRO by UPI AutoPay: start, follow, cancel; billing details for invoices; past invoices. */
export function SubscriptionPanel() {
  const queryClient = useQueryClient();
  // Back from PhonePe (?autopay=returned): keep checking until the mandate settles.
  const returnedFromPhonePe = () => new URLSearchParams(window.location.search).get('autopay') === 'returned';
  const summary = useQuery({
    queryKey: ['billing', 'summary'],
    queryFn: billingService.summary,
    refetchInterval: (q) => (q.state.data?.mandate?.state === 'SETUP_PENDING' && returnedFromPhonePe() ? 3000 : false),
  });
  const profile = useQuery({ queryKey: ['userProfile'], queryFn: () => userService.getProfile(), staleTime: 5 * 60 * 1000 });
  const confirmed = !!profile.data?.emailVerifiedAt;

  const start = useMutation({
    mutationFn: billingService.startAutopay,
    onSuccess: (url) => {
      window.location.assign(url);
    },
  });
  const cancel = useMutation({
    mutationFn: billingService.cancelAutopay,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['billing', 'summary'] }),
  });

  if (summary.isLoading) return <Panel title="Subscription">Loading…</Panel>;
  if (summary.isError || !summary.data) {
    return (
      <Panel title="Subscription">
        <p className="text-sm text-error">Couldn&apos;t load billing. Try refreshing the page.</p>
      </Panel>
    );
  }
  const s = summary.data;
  const status = subscriptionStatus(s);
  const mandate = s.mandate?.state;
  const onFreePlan = s.plan.tier !== 'PRO' && !mandate;

  return (
    <>
      <Panel
        id="subscription"
        title="Subscription"
        description="PRO is paid by UPI AutoPay. Cancel any time and keep PRO until the end of the paid period."
        actions={TONE_BADGE[status.tone] ? <Badge tone={status.tone}>{TONE_BADGE[status.tone]}</Badge> : null}
      >
        <div role="status" className="space-y-1">
          <p className="font-medium text-on-surface">{status.title}</p>
          {onFreePlan ? null : <p className="text-sm text-secondary">{status.detail}</p>}
        </div>

        {onFreePlan ? (
          // What upgrading gets you, with the real price, next to the button that does it.
          <div className="mt-4 rounded-lg border border-primary/30 bg-primary/5 p-4 sm:p-5">
            <p className="text-sm font-semibold text-primary">PRO</p>
            <p className="mt-1 text-secondary text-sm">
              <span className="text-2xl font-semibold tracking-tight text-on-surface tabular-nums">
                {formatRupees(s.price.amountPaise)}
              </span>{' '}
              per {s.price.periodDays} days, GST included
            </p>
            <ul className="mt-3 space-y-1.5 text-sm text-on-surface-variant">
              <li className="flex gap-2">
                <Check className="mt-0.5 w-4 h-4 shrink-0 text-primary" aria-hidden="true" /> 10× the ingest limit on every project billed
                to you
              </li>
              <li className="flex gap-2">
                <Check className="mt-0.5 w-4 h-4 shrink-0 text-primary" aria-hidden="true" /> A GST invoice for every payment
              </li>
            </ul>
          </div>
        ) : null}

        <div className="mt-4 flex flex-wrap items-center gap-3">
          {!s.autopayAvailable ? (
            <p className="text-sm text-secondary">Payments aren&apos;t set up on this server yet.</p>
          ) : !mandate ? (
            <>
              <button type="button" className={BUTTON.primary} disabled={!confirmed || start.isPending} onClick={() => start.mutate()}>
                {start.isPending ? 'Opening PhonePe…' : s.plan.tier === 'PRO' ? 'Turn on AutoPay' : 'Upgrade to PRO with UPI AutoPay'}
              </button>
              {!confirmed && <p className="text-xs text-warning">Confirm your email address first (Settings).</p>}
            </>
          ) : mandate === 'SETUP_PENDING' ? (
            <>
              <button type="button" className={BUTTON.secondary} disabled={start.isPending} onClick={() => start.mutate()}>
                Open the approval page again
              </button>
              <button type="button" className={BUTTON.ghost} disabled={cancel.isPending} onClick={() => cancel.mutate()}>
                Start over
              </button>
            </>
          ) : mandate === 'ACTIVE' || mandate === 'PAUSED' ? (
            <button
              type="button"
              className={BUTTON.danger}
              disabled={cancel.isPending}
              onClick={() => {
                if (
                  window.confirm(
                    'Cancel AutoPay? PRO stays active until the end of the paid period, then the project returns to the free plan.',
                  )
                )
                  cancel.mutate();
              }}
            >
              {cancel.isPending ? 'Cancelling…' : 'Cancel AutoPay'}
            </button>
          ) : null}
        </div>
        {(start.isError || cancel.isError) && (
          <p role="alert" className="mt-3 text-sm text-error">
            {apiErrorMessage(start.error ?? cancel.error, 'That did not work. Try again.')}
          </p>
        )}
      </Panel>

      <BillingDetailsForm initial={s.profile} />

      <Panel id="invoices" title="Invoices" bodyClassName="p-0">
        {s.invoices.length === 0 ? (
          <p className="px-5 py-4 text-sm text-secondary">No invoices yet. One is issued for every payment.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-outline-variant text-left text-xs text-secondary">
                  <th className="px-5 py-2 font-medium">Invoice</th>
                  <th className="px-5 py-2 font-medium">Date</th>
                  <th className="px-5 py-2 font-medium">Paid until</th>
                  <th className="px-5 py-2 text-right font-medium">Amount</th>
                </tr>
              </thead>
              <tbody>
                {s.invoices.map((i) => (
                  <tr key={i.number} className="border-b border-outline-variant/50 last:border-0">
                    <td className="px-5 py-2">
                      <Link href={ROUTES.dashboard.invoice(i.number)} className="font-mono text-primary hover:underline">
                        {i.number}
                      </Link>
                    </td>
                    <td className="px-5 py-2 text-secondary">{formatDate(i.issuedAt)}</td>
                    <td className="px-5 py-2 text-secondary">{formatDate(i.periodEnd)}</td>
                    <td className="px-5 py-2 text-right tabular-nums">{formatRupees(i.totalPaise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </>
  );
}

function BillingDetailsForm({ initial }: { initial: BillingProfile | null }) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState({
    legalName: initial?.legalName ?? '',
    gstin: initial?.gstin ?? '',
    address: initial?.address ?? '',
    stateCode: initial?.stateCode ?? '',
  });
  const save = useMutation({
    mutationFn: () =>
      billingService.saveProfile({ ...form, gstin: form.gstin || null, address: form.address || null, stateCode: form.stateCode || null }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['billing', 'summary'] }),
  });
  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => {
    save.reset();
    setForm({ ...form, [key]: e.target.value });
  };

  return (
    <Panel id="billing-details" title="Billing details" description="Printed on future invoices. Add a GSTIN to claim input tax credit.">
      <form
        className="grid grid-cols-1 gap-4 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <div>
          <label htmlFor="bill-name" className={LABEL}>
            Name or company
          </label>
          <input
            id="bill-name"
            className={INPUT}
            required
            minLength={2}
            maxLength={200}
            value={form.legalName}
            onChange={set('legalName')}
          />
        </div>
        <div>
          <label htmlFor="bill-gstin" className={LABEL}>
            GSTIN (optional)
          </label>
          <input
            id="bill-gstin"
            className={`${INPUT} uppercase`}
            maxLength={15}
            placeholder="27AAPFA1234B1Z9"
            value={form.gstin}
            onChange={set('gstin')}
          />
        </div>
        <div>
          <label htmlFor="bill-address" className={LABEL}>
            Address (optional)
          </label>
          <input id="bill-address" className={INPUT} maxLength={500} value={form.address} onChange={set('address')} />
        </div>
        <div>
          <label htmlFor="bill-state" className={LABEL}>
            GST state code (optional)
          </label>
          <input
            id="bill-state"
            className={INPUT}
            inputMode="numeric"
            pattern="\d{2}"
            maxLength={2}
            placeholder="27"
            disabled={form.gstin.length > 0}
            title="Two digits, e.g. 27 for Maharashtra. Taken from the GSTIN when there is one."
            value={form.gstin ? form.gstin.slice(0, 2) : form.stateCode}
            onChange={set('stateCode')}
          />
        </div>
        <div className="sm:col-span-2 flex items-center gap-3">
          <button type="submit" className={BUTTON.secondary} disabled={save.isPending || form.legalName.trim().length < 2}>
            {save.isPending ? 'Saving…' : 'Save details'}
          </button>
          {save.isSuccess && <span className="text-sm text-success">Saved.</span>}
          {save.isError && (
            <span role="alert" className="text-sm text-error">
              {apiErrorMessage(save.error, 'Could not save.')}
            </span>
          )}
        </div>
      </form>
    </Panel>
  );
}
