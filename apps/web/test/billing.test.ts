import { describe, expect, it } from 'vitest';
import { BillingSummary, formatRupees, subscriptionStatus } from '@/features/billing/api/billing.service';
import { ROUTES } from '@/shared/routes/routes';

const base: BillingSummary = {
  autopayAvailable: true,
  price: { amountPaise: 299900, periodDays: 30, gstIncluded: true },
  plan: { tier: 'FREE', periodEnd: null, paymentStatus: null },
  mandate: null,
  lastRenewal: null,
  profile: null,
  invoices: [],
};
const mandate = (state: NonNullable<BillingSummary['mandate']>['state']) => ({
  state,
  amountPaise: 299900,
  createdAt: '',
  activatedAt: null,
});
const pro = { tier: 'PRO' as const, periodEnd: '2026-12-31T00:00:00Z', paymentStatus: 'SUCCESS' };

describe('billing', () => {
  it('formats rupees the Indian way', () => {
    expect(formatRupees(299900)).toBe('₹2,999.00');
    expect(formatRupees(12345678)).toBe('₹1,23,456.78');
  });

  it('says what the subscription is doing', () => {
    expect(subscriptionStatus(base).title).toBe('Free plan');
    expect(subscriptionStatus({ ...base, mandate: mandate('SETUP_PENDING') }).title).toBe('Waiting for your approval');
    const on = subscriptionStatus({ ...base, plan: pro, mandate: mandate('ACTIVE') });
    expect(on).toMatchObject({ tone: 'good', title: 'AutoPay is on' });
    expect(on.detail).toContain('31 December 2026');
    const failing = subscriptionStatus({
      ...base,
      plan: { ...pro, paymentStatus: 'PAST_DUE' },
      mandate: mandate('ACTIVE'),
      lastRenewal: { state: 'FAILED', amountPaise: 299900, debitAfter: null, attempt: 2, failureCode: 'INSUFFICIENT_FUNDS' },
    });
    expect(failing.tone).toBe('bad');
    expect(failing.detail).toContain('Attempt 2 of 3 failed (INSUFFICIENT_FUNDS)');
    expect(subscriptionStatus({ ...base, plan: pro, mandate: mandate('PAUSED') }).title).toContain('paused');
    expect(subscriptionStatus({ ...base, plan: pro, mandate: mandate('CANCEL_REQUESTED') }).title).toBe('Cancelling AutoPay');
    expect(subscriptionStatus({ ...base, plan: pro }).title).toBe('PRO, without AutoPay');
  });

  it('invoice links keep the number’s slashes as path segments', () => {
    expect(ROUTES.dashboard.invoice('AM/26-27/000001')).toBe('/billing/invoices/AM/26-27/000001');
  });
});

describe('billingService', () => {
  it('reads payloads through the unwrapping api client', async () => {
    const { vi } = await import('vitest');
    const { apiClient } = await import('@/shared/api/apiClient');
    const { billingService } = await import('@/features/billing/api/billing.service');
    const get = vi.spyOn(apiClient, 'get').mockResolvedValue({ data: { autopayAvailable: true } });
    const post = vi.spyOn(apiClient, 'post').mockResolvedValue({ data: { url: 'https://pay' } });
    const put = vi.spyOn(apiClient, 'put').mockResolvedValue({ data: { profile: { legalName: 'A' } } });
    expect(await billingService.summary()).toEqual({ autopayAvailable: true });
    expect(await billingService.startAutopay()).toBe('https://pay');
    expect(await billingService.saveProfile({ legalName: 'A', gstin: null, address: null, stateCode: null })).toEqual({ legalName: 'A' });
    await billingService.invoice('AM/26-27/000001');
    expect(get).toHaveBeenLastCalledWith('/api/v1/billing/invoices/AM%2F26-27%2F000001');
    await billingService.cancelAutopay();
    expect(post).toHaveBeenLastCalledWith('/api/v1/billing/autopay/cancel');
    [get, post, put].forEach((m) => m.mockRestore());
  });
});
