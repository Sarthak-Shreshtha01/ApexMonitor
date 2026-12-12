import crypto from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { api, confirmEmail, pgQuery, registerTenant, Tenant } from './harness';

/**
 * PhonePe AutoPay against the real API, Postgres and Redis. Only PhonePe itself is faked: a small
 * in-memory gateway that keeps orders and mandates and lets each test decide how they end.
 */
const gateway = {
  orders: new Map<string, { state: 'PENDING' | 'COMPLETED' | 'FAILED'; amount: number; kind: 'setup' | 'notify'; redeemed?: boolean }>(),
  subscriptions: new Map<string, string>(),
  calls: [] as string[],
  tokenCalls: 0,
};
const realFetch = globalThis.fetch;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

async function fakePhonePe(url: string, init?: RequestInit): Promise<Response> {
  const path = new URL(url).pathname.replace(/^\/apis\/pg-sandbox/, '');
  const method = init?.method ?? 'GET';
  gateway.calls.push(`${method} ${path}`);
  if (path === '/v1/oauth/token') {
    gateway.tokenCalls += 1;
    expect(String(init?.body)).toContain('grant_type=client_credentials');
    return json({ access_token: 'tok', expires_at: Math.floor(Date.now() / 1000) + 3600, token_type: 'O-Bearer' });
  }
  expect((init?.headers as Record<string, string>).Authorization).toBe('O-Bearer tok');
  const body = init?.body ? JSON.parse(String(init.body)) : {};
  if (path === '/checkout/v2/pay') {
    expect(body.paymentFlow.type).toBe('SUBSCRIPTION_CHECKOUT_SETUP');
    expect(body.paymentFlow.subscriptionDetails).toMatchObject({ authWorkflowType: 'TRANSACTION', amountType: 'FIXED', maxAmount: 299900 });
    gateway.orders.set(body.merchantOrderId, { state: 'PENDING', amount: body.amount, kind: 'setup' });
    gateway.subscriptions.set(body.paymentFlow.subscriptionDetails.merchantSubscriptionId, 'ACTIVATION_IN_PROGRESS');
    return json({ orderId: 'OMO1', state: 'PENDING', redirectUrl: `https://mercury.example/pay/${body.merchantOrderId}` });
  }
  if (path === '/checkout/v2/subscriptions/notify') {
    expect(body.paymentFlow).toMatchObject({ type: 'SUBSCRIPTION_CHECKOUT_REDEMPTION', autoDebit: false });
    gateway.orders.set(body.merchantOrderId, { state: 'PENDING', amount: body.amount, kind: 'notify' });
    return json({ orderId: 'OMO2', state: 'NOTIFICATION_IN_PROGRESS' });
  }
  if (path === '/checkout/v2/subscriptions/redeem') {
    const order = gateway.orders.get(body.merchantOrderId)!;
    order.redeemed = true;
    return json({ transactionId: 'OM1', state: 'PENDING' });
  }
  let m = path.match(/^\/checkout\/v2\/order\/([^/]+)\/status$/);
  if (m) {
    const order = gateway.orders.get(decodeURIComponent(m[1]));
    return order ? json({ state: order.state, amount: order.amount }) : json({ code: 'ORDER_NOT_FOUND' }, 404);
  }
  m = path.match(/^\/checkout\/v2\/subscriptions\/([^/]+)\/status$/);
  if (m) return json({ state: gateway.subscriptions.get(decodeURIComponent(m[1])) ?? 'FAILED' });
  m = path.match(/^\/checkout\/v2\/subscriptions\/([^/]+)\/cancel$/);
  if (m) {
    gateway.subscriptions.set(decodeURIComponent(m[1]), 'CANCELLED');
    return new Response(null, { status: 204 });
  }
  return json({ code: 'UNKNOWN_PATH' }, 404);
}

const WEBHOOK_AUTH = crypto.createHash('sha256').update('apex-webhook:apex-webhook-password').digest('hex');
const webhook = (body: unknown, auth = WEBHOOK_AUTH) =>
  api('POST', '/api/v1/billing/webhook/phonepe-autopay', { body, headers: { authorization: auth } });

const service = async () => new (await import('@modules/billing/autopay.service')).AutopayService();
const outboxFor = (email: string) =>
  pgQuery<{ subject: string; text: string }>(
    `SELECT payload->>'subject' AS subject, payload->>'text' AS text FROM outbox WHERE topic = 'email.send' AND payload->>'to' = $1 ORDER BY id`,
    [email],
  );
const mandate = async (t: Tenant) =>
  (await pgQuery(`SELECT * FROM billing_mandates WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1`, [t.userId]))[0];
const periodEnd = async (t: Tenant) =>
  new Date((await pgQuery(`SELECT current_period_end FROM subscriptions WHERE user_id = $1`, [t.userId]))[0].current_period_end).getTime();

/** Signs a tenant up and gets them through AutoPay setup, paid. */
async function subscribed(tag: string): Promise<{ t: Tenant; email: string }> {
  const t = await registerTenant(tag);
  await confirmEmail(t);
  const [{ email }] = await pgQuery<{ email: string }>(`SELECT email FROM users WHERE id = $1`, [t.userId]);
  const res = await api('POST', '/api/v1/billing/autopay', { token: t.accessToken });
  expect(res.status).toBe(200);
  const m = await mandate(t);
  gateway.orders.get(m.setup_order_id)!.state = 'COMPLETED';
  gateway.subscriptions.set(m.merchant_subscription_id, 'ACTIVE');
  await api('GET', '/api/v1/billing/summary', { token: t.accessToken }); // back from PhonePe
  return { t, email };
}

/** Moves the tenant's paid period so it ends `days` from now (renewal window is 3 days). */
const endPeriodIn = (t: Tenant, days: number) =>
  pgQuery(`UPDATE subscriptions SET current_period_end = NOW() + make_interval(days => $2) WHERE user_id = $1`, [t.userId, days]);
/** The 24 h wait after the notice, skipped. */
const skipNoticeWait = (t: Tenant) =>
  pgQuery(
    `UPDATE billing_charges SET redeem_after = NOW() - INTERVAL '1 minute', next_check_at = NOW() - INTERVAL '1 minute' WHERE user_id = $1 AND state = 'NOTIFIED'`,
    [t.userId],
  );
const dueNow = (t: Tenant) =>
  pgQuery(`UPDATE billing_charges SET next_check_at = NOW() - INTERVAL '1 minute' WHERE user_id = $1`, [t.userId]);
const renewals = (t: Tenant) =>
  pgQuery<{ merchant_order_id: string; state: string; attempt: number; gateway_code: string | null }>(
    `SELECT merchant_order_id, state, attempt, gateway_code FROM billing_charges WHERE user_id = $1 AND kind = 'RENEWAL' ORDER BY created_at`,
    [t.userId],
  );

describe('billing: AutoPay (real stack, fake PhonePe)', () => {
  beforeAll(async () => {
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) =>
      String(input).includes('phonepe.com') ? fakePhonePe(String(input), init) : realFetch(input, init)) as typeof fetch;
    (await import('@shared/billing/phonepe-autopay')).resetPhonePeTokenForTests();
  });
  afterAll(() => {
    globalThis.fetch = realFetch;
  });
  beforeEach(() => {
    gateway.calls.length = 0;
  });

  it('setup: needs a confirmed email; the first debit activates the mandate, gives PRO, a GST invoice and a receipt', async () => {
    const t = await registerTenant('autopay-setup');
    expect((await api('POST', '/api/v1/billing/autopay', { token: t.accessToken })).status).toBe(403);
    expect(await mandate(t)).toBeUndefined();

    await confirmEmail(t);
    const start = await api('POST', '/api/v1/billing/autopay', { token: t.accessToken });
    expect(start.status).toBe(200);
    expect(start.body.data.url).toMatch(/^https:\/\/mercury\.example\/pay\/ORD_/);
    const pending = await mandate(t);
    expect(pending).toMatchObject({ state: 'SETUP_PENDING', amount_paise: 299900 });
    expect(pending.merchant_subscription_id.length).toBeLessThanOrEqual(63);

    // Opening the page again before paying hands back the same approval link.
    expect((await api('POST', '/api/v1/billing/autopay', { token: t.accessToken })).body.data.url).toBe(start.body.data.url);

    // Still pending at PhonePe: nothing changes.
    let summary = (await api('GET', '/api/v1/billing/summary', { token: t.accessToken })).body.data;
    expect(summary.plan.tier).toBe('FREE');
    expect(summary.mandate.state).toBe('SETUP_PENDING');

    gateway.orders.get(pending.setup_order_id)!.state = 'COMPLETED';
    gateway.subscriptions.set(pending.merchant_subscription_id, 'ACTIVE');
    summary = (await api('GET', '/api/v1/billing/summary', { token: t.accessToken })).body.data;
    expect(summary.plan.tier).toBe('PRO');
    expect(summary.mandate.state).toBe('ACTIVE');
    expect(summary.invoices).toHaveLength(1);
    expect(new Date(summary.plan.periodEnd).getTime() - Date.now()).toBeGreaterThan(29.9 * 86_400_000);

    // Price includes 18 % GST; buyer without a state → place of supply is the seller's: CGST + SGST.
    const inv = (await api('GET', `/api/v1/billing/invoices/${encodeURIComponent(summary.invoices[0].number)}`, { token: t.accessToken }))
      .body.data;
    expect(inv).toMatchObject({
      totalPaise: 299900,
      taxablePaise: 254153,
      cgstPaise: 22873,
      sgstPaise: 22874,
      igstPaise: 0,
      taxInvoice: true,
    });
    expect(inv.seller).toMatchObject({ name: 'Apex Test Pvt Ltd', gstin: '29ABCDE1234F1Z5' });
    expect(inv.number).toMatch(/^AM\/\d{2}-\d{2}\/\d{6}$/);

    const [{ email }] = await pgQuery<{ email: string }>(`SELECT email FROM users WHERE id = $1`, [t.userId]);
    expect((await outboxFor(email)).map((m) => m.subject)).toContain(`Receipt ${inv.number}: ₹2,999.00 for ApexMonitor PRO`);

    // One live mandate per account.
    expect((await api('POST', '/api/v1/billing/autopay', { token: t.accessToken })).status).toBe(409);

    // Someone else's invoice doesn't exist for you.
    const other = await registerTenant('autopay-other');
    expect((await api('GET', `/api/v1/billing/invoices/${encodeURIComponent(inv.number)}`, { token: other.accessToken })).status).toBe(404);
  });

  it('a setup the user never approves fails after PhonePe gives up, and a new one can start', async () => {
    const t = await registerTenant('autopay-abandon');
    await confirmEmail(t);
    await api('POST', '/api/v1/billing/autopay', { token: t.accessToken });
    const first = await mandate(t);
    gateway.orders.get(first.setup_order_id)!.state = 'FAILED';
    await dueNow(t);
    await (await service()).tick();
    expect((await mandate(t)).state).toBe('SETUP_FAILED');
    expect((await api('POST', '/api/v1/billing/autopay', { token: t.accessToken })).status).toBe(200);
    expect((await mandate(t)).merchant_subscription_id).not.toBe(first.merchant_subscription_id);
  });

  it('renewal: notice, debit no sooner than 24 h later, then one more period and the next invoice number', async () => {
    const { t } = await subscribed('autopay-renew');
    const svc = await service();
    await endPeriodIn(t, 2);
    const before = await periodEnd(t);

    await svc.tick();
    let [charge] = await renewals(t);
    expect(charge).toMatchObject({ state: 'NOTIFIED', attempt: 1 });
    expect(gateway.calls).toContain('POST /checkout/v2/subscriptions/notify');

    await svc.tick(); // within the 24 h: no debit yet
    expect(gateway.orders.get(charge.merchant_order_id)!.redeemed).toBeUndefined();
    await skipNoticeWait(t);
    await svc.tick();
    [charge] = await renewals(t);
    expect(charge.state).toBe('REDEEMING');
    expect(gateway.orders.get(charge.merchant_order_id)!.redeemed).toBe(true);

    // PhonePe says it went through; the webhook and the worker race. One period, one invoice.
    gateway.orders.get(charge.merchant_order_id)!.state = 'COMPLETED';
    await dueNow(t);
    const [hook] = await Promise.all([
      webhook({
        event: 'subscription.redemption.order.completed',
        payload: { merchantOrderId: charge.merchant_order_id, state: 'COMPLETED' },
      }),
      svc.tick(),
      svc.reconcileCharge(charge.merchant_order_id),
    ]);
    expect(hook.status).toBe(200);
    expect((await renewals(t))[0].state).toBe('COMPLETED');
    expect((await periodEnd(t)) - before).toBe(30 * 86_400_000);
    const invoices = await pgQuery<{ number: string }>(`SELECT number FROM invoices WHERE user_id = $1 ORDER BY id`, [t.userId]);
    expect(invoices).toHaveLength(2);
    const seq = invoices.map((i) => Number(i.number.split('/')[2]));
    expect(seq[1]).toBeGreaterThan(seq[0]);

    await svc.tick(); // the new period is a month away: nothing to do
    expect(await renewals(t)).toHaveLength(1);
  });

  it('dunning: a failed debit emails the user, retries a day later, and stops after three attempts', async () => {
    const { t, email } = await subscribed('autopay-dunning');
    const svc = await service();
    await endPeriodIn(t, 1);
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      await svc.tick();
      await skipNoticeWait(t);
      await svc.tick();
      const charge = (await renewals(t)).at(-1)!;
      expect(charge.attempt).toBe(attempt);
      gateway.orders.get(charge.merchant_order_id)!.state = 'FAILED';
      await dueNow(t);
      await svc.tick();
      expect((await renewals(t)).at(-1)!.state).toBe('FAILED');

      await svc.tick(); // no retry within a day
      expect(await renewals(t)).toHaveLength(attempt);
      await pgQuery(`UPDATE billing_charges SET completed_at = NOW() - INTERVAL '25 hours' WHERE user_id = $1 AND state = 'FAILED'`, [
        t.userId,
      ]);
    }
    await svc.tick();
    expect(await renewals(t)).toHaveLength(3);

    const subjects = (await outboxFor(email)).map((m) => m.subject);
    expect(subjects).toContain('Payment for ApexMonitor PRO failed (attempt 1 of 3)');
    expect(subjects).toContain('Payment for ApexMonitor PRO failed (attempt 2 of 3)');
    expect(subjects).toContain('ApexMonitor PRO could not be renewed');
    expect((await pgQuery(`SELECT payment_status FROM subscriptions WHERE user_id = $1`, [t.userId]))[0].payment_status).toBe('PAST_DUE');
    // PRO itself still runs to the end of what was paid.
    expect((await api('GET', '/api/v1/billing/summary', { token: t.accessToken })).body.data.plan.tier).toBe('PRO');
  });

  it('a mandate revoked in the UPI app stops renewals and tells the user; PRO runs to the end of the period', async () => {
    const { t, email } = await subscribed('autopay-revoke');
    const svc = await service();
    await endPeriodIn(t, 2);
    await svc.tick();
    expect((await renewals(t))[0].state).toBe('NOTIFIED');

    const m = await mandate(t);
    gateway.subscriptions.set(m.merchant_subscription_id, 'REVOKED');
    expect(
      (await webhook({ event: 'subscription.revoked', payload: { merchantSubscriptionId: m.merchant_subscription_id, state: 'REVOKED' } }))
        .status,
    ).toBe(200);
    expect((await mandate(t)).state).toBe('REVOKED');
    expect((await renewals(t))[0]).toMatchObject({ state: 'FAILED', gateway_code: 'MANDATE_REVOKED' });
    expect((await outboxFor(email)).map((x) => x.subject)).toContain('ApexMonitor AutoPay was turned off');
    await skipNoticeWait(t);
    await svc.tick();
    expect(gateway.calls).not.toContain('POST /checkout/v2/subscriptions/redeem');
    expect((await api('GET', '/api/v1/billing/summary', { token: t.accessToken })).body.data.plan.tier).toBe('PRO');
  });

  it('cancel: PhonePe is asked to cancel, pending notices are dropped, PRO stays until the period ends', async () => {
    const { t } = await subscribed('autopay-cancel');
    await endPeriodIn(t, 2);
    await (await service()).tick();
    const res = await api('POST', '/api/v1/billing/autopay/cancel', { token: t.accessToken });
    expect(res.status).toBe(200);
    expect(gateway.calls.some((c) => c.endsWith('/cancel'))).toBe(true);
    expect((await mandate(t)).state).toBe('CANCELLED');
    expect((await renewals(t))[0]).toMatchObject({ state: 'FAILED', gateway_code: 'CANCELLED_BY_USER' });
    const summary = (await api('GET', '/api/v1/billing/summary', { token: t.accessToken })).body.data;
    expect(summary.plan.tier).toBe('PRO');
    expect(summary.mandate).toBeNull();
    expect((await api('POST', '/api/v1/billing/autopay/cancel', { token: t.accessToken })).status).toBe(409);
  });

  it('webhooks need the configured credentials; unknown orders change nothing', async () => {
    expect((await webhook({ event: 'subscription.redemption.order.completed', payload: { merchantOrderId: 'x' } }, 'nope')).status).toBe(
      401,
    );
    expect((await api('POST', '/api/v1/billing/webhook/phonepe-autopay', { body: {} })).status).toBe(401);
    const res = await webhook({ event: 'subscription.redemption.order.completed', payload: { merchantOrderId: 'ORD_unknown' } });
    expect(res.status).toBe(200);
    expect(res.body.data.outcome).toBe('ignored');
  });

  it('billing details: a GSTIN from another state makes the next invoice IGST, and earlier invoices never change', async () => {
    const { t } = await subscribed('autopay-gstin');
    const first = (await api('GET', '/api/v1/billing/summary', { token: t.accessToken })).body.data.invoices[0].number;
    const bad = await api('PUT', '/api/v1/billing/profile', { token: t.accessToken, body: { legalName: 'Acme', gstin: 'NOT-A-GSTIN' } });
    expect(bad.status).toBe(400);
    const saved = await api('PUT', '/api/v1/billing/profile', {
      token: t.accessToken,
      body: { legalName: 'Acme Software LLP', gstin: '27aapfa1234b1z9', address: 'Pune' },
    });
    expect(saved.status).toBe(200);
    expect(saved.body.data.profile).toMatchObject({ gstin: '27AAPFA1234B1Z9', stateCode: '27' });

    const svc = await service();
    await endPeriodIn(t, 2);
    await svc.tick();
    await skipNoticeWait(t);
    await svc.tick();
    const charge = (await renewals(t))[0];
    gateway.orders.get(charge.merchant_order_id)!.state = 'COMPLETED';
    await dueNow(t);
    await svc.tick();

    const list = (await api('GET', '/api/v1/billing/summary', { token: t.accessToken })).body.data.invoices;
    const latest = (await api('GET', `/api/v1/billing/invoices/${encodeURIComponent(list[0].number)}`, { token: t.accessToken })).body.data;
    expect(latest).toMatchObject({
      igstPaise: 45747,
      cgstPaise: 0,
      sgstPaise: 0,
      buyer: { name: 'Acme Software LLP', gstin: '27AAPFA1234B1Z9' },
    });
    const original = (await api('GET', `/api/v1/billing/invoices/${encodeURIComponent(first)}`, { token: t.accessToken })).body.data;
    expect(original.buyer.gstin).toBeNull();
    expect(original.cgstPaise).toBe(22873);
  });
});
