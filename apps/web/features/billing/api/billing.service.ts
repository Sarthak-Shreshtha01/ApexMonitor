import { apiClient } from '@/shared/api/apiClient';
import { ENDPOINTS } from '@/shared/api/endpoints';

export type MandateState = 'SETUP_PENDING' | 'ACTIVE' | 'PAUSED' | 'CANCEL_REQUESTED';

export interface BillingProfile {
  legalName: string;
  gstin: string | null;
  address: string | null;
  stateCode: string | null;
}

export interface BillingSummary {
  autopayAvailable: boolean;
  price: { amountPaise: number; periodDays: number; gstIncluded: boolean };
  plan: { tier: 'PRO' | 'FREE'; periodEnd: string | null; paymentStatus: string | null };
  mandate: { state: MandateState; amountPaise: number; createdAt: string; activatedAt: string | null } | null;
  lastRenewal: { state: string; amountPaise: number; debitAfter: string | null; attempt: number; failureCode: string | null } | null;
  profile: BillingProfile | null;
  invoices: Array<{ number: string; issuedAt: string; totalPaise: number; periodEnd: string }>;
}

export interface Invoice {
  number: string;
  issuedAt: string;
  description: string;
  periodStart: string;
  periodEnd: string;
  seller: { name: string; address: string | null; gstin: string | null; stateCode: string | null };
  buyer: { name: string; email: string; address: string | null; gstin: string | null; stateCode: string | null };
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalPaise: number;
  taxInvoice: boolean;
}

/** ₹2,999.00 */
export const formatRupees = (paise: number): string =>
  `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** What the subscription panel says, from the summary. Kept pure so it can be tested. */
export function subscriptionStatus(s: BillingSummary): { tone: 'good' | 'warn' | 'bad' | 'neutral'; title: string; detail: string } {
  const until = s.plan.periodEnd
    ? new Date(s.plan.periodEnd).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })
    : null;
  const failed = s.lastRenewal?.state === 'FAILED' && s.plan.paymentStatus === 'PAST_DUE';
  switch (s.mandate?.state) {
    case 'SETUP_PENDING':
      return {
        tone: 'warn',
        title: 'Waiting for your approval',
        detail: 'Approve the AutoPay mandate in your UPI app to finish. This page updates by itself.',
      };
    case 'ACTIVE':
      if (failed) {
        return {
          tone: 'bad',
          title: 'The last renewal payment failed',
          detail: `Attempt ${s.lastRenewal!.attempt} of 3 failed${s.lastRenewal!.failureCode ? ` (${s.lastRenewal!.failureCode})` : ''}. We retry daily; PRO stays active until ${until ?? 'the end of the paid period'}.`,
        };
      }
      return {
        tone: 'good',
        title: 'AutoPay is on',
        detail: until
          ? `PRO renews automatically. Paid until ${until}; your UPI app notifies you a day before each debit.`
          : 'PRO renews automatically.',
      };
    case 'PAUSED':
      return {
        tone: 'warn',
        title: 'AutoPay is paused in your UPI app',
        detail: `Nothing will be debited while it is paused. PRO stays active until ${until ?? 'the end of the paid period'}.`,
      };
    case 'CANCEL_REQUESTED':
      return {
        tone: 'neutral',
        title: 'Cancelling AutoPay',
        detail: `No more debits. PRO stays active until ${until ?? 'the end of the paid period'}.`,
      };
    default:
      if (s.plan.tier === 'PRO')
        return { tone: 'neutral', title: 'PRO, without AutoPay', detail: `Paid until ${until}. It will not renew by itself.` };
      return { tone: 'neutral', title: 'Free plan', detail: 'Upgrade to PRO for 10× the ingest limit on every project billed to you.' };
  }
}

// apiClient unwraps the `{ data }` envelope, so `response.data` is the payload itself.
export const billingService = {
  summary: async (): Promise<BillingSummary> => (await apiClient.get<BillingSummary>(ENDPOINTS.billing.summary)).data,
  saveProfile: async (profile: BillingProfile): Promise<BillingProfile> =>
    (await apiClient.put<{ profile: BillingProfile }>(ENDPOINTS.billing.profile, profile)).data.profile,
  startAutopay: async (): Promise<string> => (await apiClient.post<{ url: string }>(ENDPOINTS.billing.autopay)).data.url,
  cancelAutopay: async (): Promise<void> => {
    await apiClient.post(ENDPOINTS.billing.autopayCancel);
  },
  invoice: async (number: string): Promise<Invoice> => (await apiClient.get<Invoice>(ENDPOINTS.billing.invoice(number))).data,
};
