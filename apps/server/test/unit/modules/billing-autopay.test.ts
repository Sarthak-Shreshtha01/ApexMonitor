import crypto from 'crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { appWith, FakePg, FakeRedis } from '../../helpers/fakes';

const redis = new FakeRedis();
const pg = new FakePg();
vi.mock('@infrastructure/redis', () => ({ getRedis: () => redis }));
vi.mock('@infrastructure/db/postgres', () => ({ getPg: () => pg }));

const gw = {
  setup: vi.fn(),
  notify: vi.fn(),
  redeem: vi.fn(),
  orderStatus: vi.fn(),
  subscriptionStatus: vi.fn(),
  cancel: vi.fn(),
};
vi.mock('@shared/billing/phonepe-autopay', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  PhonePeAutopay: gw,
}));

const { splitInclusiveGst, financialYear, invoiceNumber } = await import('@shared/billing/gst');
const real = await vi.importActual<typeof import('@shared/billing/phonepe-autopay')>('@shared/billing/phonepe-autopay');
const { PhonePeApiError } = real;
const { AutopayService, mandateStateFor, RENEWAL_ATTEMPTS } = await import('@modules/billing/autopay.service');
const { AutopayController } = await import('@modules/billing/billing.controller');
const { BillingWorker } = await import('@workers/billing.worker');
const { config } = await import('@config');

const USER = 'usr_1';
const sqlOf = (re: RegExp) => pg.calls.filter((c) => re.test(c.sql));
const charge = (o: Record<string, unknown> = {}) => ({
  merchant_order_id: 'ORD_1',
  merchant_subscription_id: 'SUB_1',
  user_id: USER,
  kind: 'RENEWAL',
  amount_paise: 299900,
  renews_period_end: new Date(),
  attempt: 1,
  state: 'NOTIFY_PENDING',
  redeem_after: null,
  created_at: new Date(),
  ...o,
});
/** Answers the "load the charge" query with `c`. */
const withCharge = (c: Record<string, unknown>) => pg.respond([c], /SELECT \* FROM billing_charges/);
/** Makes the `nth` query matching `re` throw `error`; returns a function that undoes it. */
function failOnce(re: RegExp, error: Error, nth = 1): () => void {
  const original = pg.query;
  let seen = 0;
  pg.query = vi.fn(async (sql: string, params: unknown[] = []) => {
    if (re.test(sql) && ++seen === nth) {
      pg.calls.push({ sql, params });
      throw error;
    }
    return original(sql, params);
  }) as typeof pg.query;
  pg.connect = vi.fn(async () => ({ query: pg.query, release: vi.fn() })) as typeof pg.connect;
  return () => {
    pg.query = original;
    pg.connect = vi.fn(async () => ({ query: original, release: vi.fn() })) as typeof pg.connect;
  };
}
const gatewayError = (status: number, code = 'BAD_REQUEST') => new PhonePeApiError(status, code, code);

beforeEach(() => {
  pg.calls = [];
  (pg as unknown as { responses: unknown[] }).responses = [];
  Object.values(gw).forEach((f) => f.mockReset());
  gw.subscriptionStatus.mockResolvedValue({ state: 'ACTIVE' });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});

describe('GST on GST-inclusive prices', () => {
  it('splits CGST + SGST within the state, IGST across states, and nothing for an unregistered seller', () => {
    expect(splitInclusiveGst(299900, '29', null)).toEqual({
      taxablePaise: 254153,
      cgstPaise: 22873,
      sgstPaise: 22874,
      igstPaise: 0,
      totalPaise: 299900,
    });
    expect(splitInclusiveGst(299900, '29', '29').cgstPaise).toBe(22873);
    expect(splitInclusiveGst(299900, '29', '27')).toEqual({
      taxablePaise: 254153,
      cgstPaise: 0,
      sgstPaise: 0,
      igstPaise: 45747,
      totalPaise: 299900,
    });
    expect(splitInclusiveGst(299900, undefined, '27')).toEqual({
      taxablePaise: 299900,
      cgstPaise: 0,
      sgstPaise: 0,
      igstPaise: 0,
      totalPaise: 299900,
    });
    for (const total of [1, 99, 100, 118, 299900, 123457]) {
      const s = splitInclusiveGst(total, '29', null);
      expect(s.taxablePaise + s.cgstPaise + s.sgstPaise + s.igstPaise).toBe(total);
    }
  });

  it('financial years start on 1 April in IST, and invoice numbers fit 16 characters', () => {
    expect(financialYear(new Date('2027-03-31T18:29:59Z'))).toBe('2026-27'); // 23:59 IST on 31 March
    expect(financialYear(new Date('2027-03-31T18:30:00Z'))).toBe('2027-28'); // 00:00 IST on 1 April
    expect(financialYear(new Date('2099-12-12T00:00:00Z'))).toBe('2099-00');
    expect(invoiceNumber('ABC', '2026-27', 42)).toBe('ABC/26-27/000042');
    expect(invoiceNumber('ABC', '2026-27', 42).length).toBeLessThanOrEqual(16);
  });
});

describe('PhonePe AutoPay client', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    real.resetPhonePeTokenForTests();
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());
  const ok = (body: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), { status });
  const token = () => ok({ access_token: 'T1', expires_at: Math.floor(Date.now() / 1000) + 3600 });

  it('gets a token once (form-encoded client credentials), then calls with O-Bearer', async () => {
    fetchMock
      .mockResolvedValueOnce(token())
      .mockResolvedValueOnce(ok({ state: 'ACTIVE' }))
      .mockResolvedValueOnce(ok({ state: 'COMPLETED', amount: 1 }));
    expect(await real.PhonePeAutopay.subscriptionStatus('SUB 1')).toEqual({ state: 'ACTIVE' });
    await real.PhonePeAutopay.orderStatus('ORD_1');
    const [tokenUrl, tokenInit] = fetchMock.mock.calls[0];
    expect(tokenUrl).toBe('https://api-preprod.phonepe.com/apis/pg-sandbox/v1/oauth/token');
    expect(String(tokenInit.body)).toBe(
      'client_id=UNIT_CLIENT&client_version=1&client_secret=unit-client-secret&grant_type=client_credentials',
    );
    expect(fetchMock.mock.calls[1][0]).toBe('https://api-preprod.phonepe.com/apis/pg-sandbox/checkout/v2/subscriptions/SUB%201/status');
    expect(fetchMock.mock.calls[1][1].headers.Authorization).toBe('O-Bearer T1');
    expect(fetchMock.mock.calls[2][0]).toMatch(/\/checkout\/v2\/order\/ORD_1\/status$/);
    expect(fetchMock).toHaveBeenCalledTimes(3); // token reused
  });

  it('sends the setup, notify, redeem and cancel requests PhonePe documents', async () => {
    fetchMock
      .mockResolvedValueOnce(token())
      .mockResolvedValueOnce(ok({ redirectUrl: 'https://pay' }))
      .mockResolvedValueOnce(ok({ state: 'NOTIFICATION_IN_PROGRESS' }))
      .mockResolvedValueOnce(ok({ state: 'PENDING' }))
      .mockResolvedValueOnce(ok(null, 204));
    await real.PhonePeAutopay.setup({
      merchantOrderId: 'O1',
      merchantSubscriptionId: 'S1',
      amountPaise: 299900,
      redirectUrl: 'https://app/billing',
    });
    await real.PhonePeAutopay.notify({ merchantOrderId: 'O2', merchantSubscriptionId: 'S1', amountPaise: 299900 });
    await real.PhonePeAutopay.redeem('O2');
    expect(await real.PhonePeAutopay.cancel('S1')).toEqual({});
    const bodies = fetchMock.mock.calls.slice(1, 4).map(([, init]) => JSON.parse(init.body));
    expect(bodies[0]).toMatchObject({
      merchantOrderId: 'O1',
      amount: 299900,
      paymentFlow: {
        type: 'SUBSCRIPTION_CHECKOUT_SETUP',
        merchantUrls: { redirectUrl: 'https://app/billing' },
        subscriptionDetails: {
          subscriptionType: 'RECURRING',
          merchantSubscriptionId: 'S1',
          authWorkflowType: 'TRANSACTION',
          amountType: 'FIXED',
          maxAmount: 299900,
        },
      },
    });
    expect(bodies[1]).toMatchObject({
      merchantOrderId: 'O2',
      paymentFlow: { type: 'SUBSCRIPTION_CHECKOUT_REDEMPTION', redemptionRetryStrategy: 'STANDARD', autoDebit: false },
    });
    expect(bodies[2]).toEqual({ merchantOrderId: 'O2' });
    expect(fetchMock.mock.calls[4][0]).toMatch(/\/subscriptions\/S1\/cancel$/);
  });

  it('errors: 4xx are final, 5xx/429/network are retryable, and a 401 drops the cached token', async () => {
    fetchMock.mockResolvedValueOnce(token()).mockResolvedValueOnce(ok({ code: 'INVALID', message: 'bad' }, 400));
    const e400 = await real.PhonePeAutopay.redeem('O').catch((e) => e);
    expect(e400).toMatchObject({ status: 400, code: 'INVALID', retryable: false });

    fetchMock.mockResolvedValueOnce(ok({}, 401));
    expect((await real.PhonePeAutopay.redeem('O').catch((e) => e)).retryable).toBe(false);
    fetchMock.mockResolvedValueOnce(token()).mockResolvedValueOnce(new Response('oops', { status: 503 }));
    const e503 = await real.PhonePeAutopay.redeem('O').catch((e) => e);
    expect(e503).toMatchObject({ status: 503, code: 'HTTP_503', retryable: true });
    expect(fetchMock.mock.calls.filter(([u]) => String(u).endsWith('/oauth/token'))).toHaveLength(2); // fetched again after the 401

    fetchMock.mockRejectedValueOnce(new Error('ECONNRESET'));
    expect(await real.PhonePeAutopay.redeem('O').catch((e) => e)).toMatchObject({ status: 0, code: 'NETWORK', retryable: true });
    expect(new PhonePeApiError(429, 'RATE', 'x').retryable).toBe(true);

    real.resetPhonePeTokenForTests();
    fetchMock.mockResolvedValueOnce(ok({}));
    expect(await real.PhonePeAutopay.redeem('O').catch((e) => e)).toMatchObject({ code: 'NO_TOKEN' });
  });

  it('a token without expiry is kept for ten minutes', async () => {
    fetchMock.mockResolvedValueOnce(ok({ access_token: 'T2' })).mockImplementation(async () => ok({ state: 'ACTIVE' }));
    await real.PhonePeAutopay.subscriptionStatus('S');
    await real.PhonePeAutopay.subscriptionStatus('S');
    expect(fetchMock.mock.calls.filter(([u]) => String(u).endsWith('/oauth/token'))).toHaveLength(1);
  });

  it('webhook authorization is SHA256(username:password), compared exactly', () => {
    const good = crypto.createHash('sha256').update('hook-user:hook-pass').digest('hex');
    expect(real.verifyAutopayWebhook(good)).toBe(true);
    expect(real.verifyAutopayWebhook(`SHA256 ${good.toUpperCase()}`)).toBe(true);
    expect(real.verifyAutopayWebhook(good.slice(1))).toBe(false);
    expect(real.verifyAutopayWebhook(`${good.slice(0, -1)}0`)).toBe(good.endsWith('0'));
    expect(real.verifyAutopayWebhook(undefined)).toBe(false);
  });

  it('ids fit PhonePe limits', () => {
    const id = real.newMerchantId('ORD');
    expect(id).toMatch(/^ORD_\d+_[0-9a-f]{20}$/);
    expect(id.length).toBeLessThanOrEqual(63);
  });

  it('without credentials nothing is called', async () => {
    const saved = config.PHONEPE_CLIENT_ID;
    config.PHONEPE_CLIENT_ID = undefined;
    try {
      await expect(real.PhonePeAutopay.redeem('O')).rejects.toThrow('BILLING_NOT_CONFIGURED');
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      config.PHONEPE_CLIENT_ID = saved;
    }
  });
});

describe('mandate states', () => {
  it('maps every PhonePe state', () => {
    expect(mandateStateFor('ACTIVE')).toBe('ACTIVE');
    for (const s of ['PAUSED', 'PAUSE_IN_PROGRESS', 'UNPAUSE_IN_PROGRESS'] as const) expect(mandateStateFor(s)).toBe('PAUSED');
    expect(mandateStateFor('CANCELLED')).toBe('CANCELLED');
    expect(mandateStateFor('REVOKED')).toBe('REVOKED');
    expect(mandateStateFor('REVOKE_IN_PROGRESS')).toBe('REVOKED');
    expect(mandateStateFor('EXPIRED')).toBe('EXPIRED');
    expect(mandateStateFor('FAILED')).toBe('SETUP_FAILED');
    expect(mandateStateFor('ACTIVATION_IN_PROGRESS')).toBeNull();
    expect(mandateStateFor('CANCEL_IN_PROGRESS')).toBeNull();
  });
});

describe('AutopayService', () => {
  const svc = new AutopayService();

  describe('start', () => {
    it('records the mandate and its first charge, then returns PhonePe’s approval link', async () => {
      gw.setup.mockResolvedValue({ redirectUrl: 'https://mercury/pay' });
      expect(await svc.start(USER)).toBe('https://mercury/pay');
      const [mandateInsert] = sqlOf(/INSERT INTO billing_mandates/);
      expect(mandateInsert.params.slice(1)).toEqual([USER, expect.stringMatching(/^ORD_/), 299900]);
      expect(sqlOf(/INSERT INTO billing_charges/)[0].sql).toContain("'SETUP'");
      expect(gw.setup.mock.calls[0][0]).toMatchObject({
        amountPaise: 299900,
        redirectUrl: 'http://localhost:3001/billing?autopay=returned',
      });
      expect(sqlOf(/SET redirect_url/)[0].params[1]).toBe('https://mercury/pay');
    });

    it('refuses a second mandate, and loses a race to another tab cleanly', async () => {
      pg.respond([{ state: 'ACTIVE' }], /FROM billing_mandates WHERE user_id/);
      await expect(svc.start(USER)).rejects.toThrow('AUTOPAY_ALREADY_ACTIVE');
      const restore = failOnce(/INSERT INTO billing_mandates/, Object.assign(new Error('duplicate'), { code: '23505' }));
      try {
        await expect(svc.start(USER)).rejects.toThrow('AUTOPAY_ALREADY_ACTIVE');
      } finally {
        restore();
      }
      expect(gw.setup).not.toHaveBeenCalled();
      const other = failOnce(/INSERT INTO billing_mandates/, new Error('connection lost'));
      try {
        await expect(svc.start(USER)).rejects.toThrow('connection lost');
      } finally {
        other();
      }
    });

    it('reuses a fresh pending approval link; replaces a stale one', async () => {
      const pending = {
        state: 'SETUP_PENDING',
        merchant_subscription_id: 'SUB_P',
        setup_order_id: 'ORD_P',
        redirect_url: 'https://old',
        created_at: new Date(),
      };
      pg.respond([pending], /FROM billing_mandates WHERE user_id/);
      pg.respond([pending], /FROM billing_mandates WHERE user_id/);
      expect(await svc.start(USER)).toBe('https://old');

      const stale = { ...pending, created_at: new Date(Date.now() - 55 * 60_000) };
      pg.respond([stale], /FROM billing_mandates WHERE user_id/);
      pg.respond([stale], /FROM billing_mandates WHERE user_id/);
      gw.setup.mockResolvedValue({ redirectUrl: 'https://new' });
      expect(await svc.start(USER)).toBe('https://new');
      expect(sqlOf(/SET state = 'SETUP_FAILED'/)[0].params).toEqual(['SUB_P']);
    });

    it('a gateway refusal abandons the attempt and says why', async () => {
      gw.setup.mockRejectedValue(gatewayError(400, 'INVALID_MERCHANT'));
      await expect(svc.start(USER)).rejects.toThrow('PhonePe AutoPay setup failed');
      expect(sqlOf(/UPDATE billing_charges SET state = 'FAILED'/)[0].params[1]).toBe('INVALID_MERCHANT');
    });

    it('is off without credentials', async () => {
      const saved = config.PHONEPE_CLIENT_ID;
      config.PHONEPE_CLIENT_ID = undefined;
      try {
        await expect(svc.start(USER)).rejects.toThrow('BILLING_NOT_CONFIGURED');
      } finally {
        config.PHONEPE_CLIENT_ID = saved;
      }
    });
  });

  describe('cancel', () => {
    it('needs a mandate; drops an unapproved one locally', async () => {
      await expect(svc.cancel(USER)).rejects.toThrow('AUTOPAY_NOT_ACTIVE');
      pg.respond(
        [{ state: 'SETUP_PENDING', merchant_subscription_id: 'SUB_P', setup_order_id: 'ORD_P' }],
        /FROM billing_mandates WHERE user_id/,
      );
      await svc.cancel(USER);
      expect(gw.cancel).not.toHaveBeenCalled();
      expect(sqlOf(/SET state = 'SETUP_FAILED'/)).toHaveLength(1);
    });

    it('asks PhonePe, drops debits not yet sent, and tolerates a mandate PhonePe already ended', async () => {
      pg.respond([{ state: 'ACTIVE', merchant_subscription_id: 'SUB_A' }], /FROM billing_mandates WHERE user_id/);
      gw.cancel.mockRejectedValue(gatewayError(400, 'ALREADY_CANCELLED'));
      await svc.cancel(USER);
      expect(gw.cancel).toHaveBeenCalledWith('SUB_A');
      expect(sqlOf(/SET state = 'CANCEL_REQUESTED'/)).toHaveLength(1);
      expect(sqlOf(/gateway_code = 'CANCELLED_BY_USER'/)[0].sql).toContain("state IN ('NOTIFY_PENDING', 'NOTIFIED')");

      pg.respond([{ state: 'ACTIVE', merchant_subscription_id: 'SUB_A' }], /FROM billing_mandates WHERE user_id/);
      gw.cancel.mockRejectedValue(gatewayError(503));
      await expect(svc.cancel(USER)).rejects.toMatchObject({ status: 503 });

      pg.respond([{ state: 'CANCEL_REQUESTED', merchant_subscription_id: 'SUB_A' }], /FROM billing_mandates WHERE user_id/);
      gw.cancel.mockReset();
      await svc.cancel(USER);
      expect(gw.cancel).not.toHaveBeenCalled();
    });
  });

  describe('reconcileCharge', () => {
    it('does nothing for unknown, completed or (unless forced) failed charges', async () => {
      await svc.reconcileCharge('ORD_X');
      withCharge(charge({ state: 'COMPLETED' }));
      await svc.reconcileCharge('ORD_1');
      withCharge(charge({ state: 'FAILED' }));
      await svc.reconcileCharge('ORD_1');
      expect(gw.orderStatus).not.toHaveBeenCalled();
    });

    it('notice: checks the mandate, notifies, and waits 24 h before the debit', async () => {
      withCharge(charge());
      gw.notify.mockResolvedValue({ state: 'NOTIFICATION_IN_PROGRESS' });
      await svc.reconcileCharge('ORD_1');
      expect(gw.subscriptionStatus).toHaveBeenCalledWith('SUB_1');
      const [upd] = sqlOf(/SET state = 'NOTIFIED'/);
      expect((upd.params[1] as Date).getTime() - Date.now()).toBeGreaterThan(24 * 3600_000);
    });

    it('notice: retries later on a gateway outage; fails (and emails) on a refusal; accepts a repeat it already has', async () => {
      withCharge(charge());
      gw.notify.mockRejectedValue(gatewayError(502));
      await svc.reconcileCharge('ORD_1');
      expect(sqlOf(/SET next_check_at/)).toHaveLength(1);

      withCharge(charge());
      gw.notify.mockRejectedValue(gatewayError(400, 'MANDATE_LIMIT'));
      gw.orderStatus.mockRejectedValue(gatewayError(404));
      pg.respond([{}], /UPDATE billing_charges SET state = 'FAILED'/);
      pg.respond([{ email: 'u@x.test', current_period_end: new Date() }], /FROM users u LEFT JOIN subscriptions/);
      await svc.reconcileCharge('ORD_1');
      expect(sqlOf(/UPDATE billing_charges SET state = 'FAILED'/).at(-1)!.params[1]).toBe('MANDATE_LIMIT');
      expect(sqlOf(/payment_status = 'PAST_DUE'/)).toHaveLength(1);
      const mail = JSON.parse(sqlOf(/'email.send'/).at(-1)!.params[0] as string);
      expect(mail.subject).toBe(`Payment for ApexMonitor PRO failed (attempt 1 of ${RENEWAL_ATTEMPTS})`);

      withCharge(charge());
      gw.notify.mockRejectedValue(gatewayError(409, 'DUPLICATE'));
      gw.orderStatus.mockResolvedValue({ state: 'PENDING' });
      await svc.reconcileCharge('ORD_1');
      expect(sqlOf(/SET state = 'NOTIFIED'/)).toHaveLength(1);
    });

    it('notified: waits until redeem_after, then claims the charge and debits once', async () => {
      withCharge(charge({ state: 'NOTIFIED', redeem_after: new Date(Date.now() + 3600_000) }));
      await svc.reconcileCharge('ORD_1');
      expect(gw.redeem).not.toHaveBeenCalled();

      withCharge(charge({ state: 'NOTIFIED', redeem_after: new Date(Date.now() - 1000) }));
      pg.respond([{}], /SET state = 'REDEEMING'/);
      gw.redeem.mockResolvedValue({ state: 'PENDING' });
      await svc.reconcileCharge('ORD_1');
      expect(gw.redeem).toHaveBeenCalledWith('ORD_1');

      withCharge(charge({ state: 'NOTIFIED', redeem_after: new Date(Date.now() - 1000) })); // another replica claimed it
      await svc.reconcileCharge('ORD_1');
      expect(gw.redeem).toHaveBeenCalledTimes(1);

      withCharge(charge({ state: 'NOTIFIED', redeem_after: new Date(Date.now() - 1000) }));
      pg.respond([{}], /SET state = 'REDEEMING'/);
      gw.redeem.mockRejectedValue(gatewayError(400, 'SUBSCRIPTION_INACTIVE'));
      pg.respond([{ email: 'u@x.test', current_period_end: null }], /FROM users u LEFT JOIN subscriptions/);
      await svc.reconcileCharge('ORD_1');
      expect(sqlOf(/UPDATE billing_charges SET state = 'FAILED'/).at(-1)!.params).toEqual(['ORD_1', 'SUBSCRIPTION_INACTIVE', 'REDEEMING']);
    });

    it('a mandate that is no longer active fails the charge quietly and syncs the mandate', async () => {
      withCharge(charge());
      gw.subscriptionStatus.mockResolvedValue({ state: 'PAUSED' });
      pg.respond([{ user_id: USER, state: 'ACTIVE' }], /SELECT user_id, state FROM billing_mandates/);
      await svc.reconcileCharge('ORD_1');
      expect(gw.notify).not.toHaveBeenCalled();
      expect(sqlOf(/UPDATE billing_charges SET state = 'FAILED'/).at(-1)!.params[1]).toBe('MANDATE_PAUSED');
      expect(sqlOf(/'email.send'/)).toHaveLength(0);

      withCharge(charge());
      gw.subscriptionStatus.mockRejectedValue(gatewayError(0, 'NETWORK'));
      await svc.reconcileCharge('ORD_1');
      expect(sqlOf(/SET next_check_at/).length).toBeGreaterThan(0);
    });

    it('completed debit: one transaction marks it, extends PRO, invoices it, then clears the tier cache', async () => {
      withCharge(charge({ state: 'REDEEMING' }));
      gw.orderStatus.mockResolvedValue({ state: 'COMPLETED', amount: 299900 });
      pg.respond([{}], /SET state = 'COMPLETED'/);
      pg.respond([{ period_start: new Date(), period_end: new Date() }], /UPDATE subscriptions SET/);
      pg.respond(
        [{ email: 'u@x.test', name: 'U', state_code: '27', legal_name: 'Acme', gstin: '27AAPFA1234B1Z9', address: null }],
        /FROM users u LEFT JOIN billing_profiles/,
      );
      pg.respond([{ last_number: 3 }], /invoice_counters/);
      redis.store.set(`tier:${USER}`, 'FREE');
      await svc.reconcileCharge('ORD_1');
      const inv = sqlOf(/INSERT INTO invoices/)[0];
      expect(inv.params.slice(9, 14)).toEqual([254153, 0, 0, 45747, 299900]); // other state → IGST
      expect(JSON.parse(inv.params[8] as string)).toMatchObject({ name: 'Acme', gstin: '27AAPFA1234B1Z9' });
      expect(redis.store.has(`tier:${USER}`)).toBe(false);

      withCharge(charge({ state: 'REDEEMING' })); // someone else completed it first
      redis.store.set(`tier:${USER}`, 'FREE');
      await svc.reconcileCharge('ORD_1');
      expect(redis.store.get(`tier:${USER}`)).toBe('FREE');
    });

    it('setup completed: the mandate becomes active', async () => {
      withCharge(charge({ kind: 'SETUP', state: 'PENDING' }));
      gw.orderStatus.mockResolvedValue({ state: 'COMPLETED', amount: 299900 });
      pg.respond([{}], /SET state = 'COMPLETED'/);
      pg.respond([{ period_start: new Date(), period_end: new Date() }], /UPDATE subscriptions SET/);
      pg.respond(
        [{ email: 'u@x.test', name: 'U', state_code: null, legal_name: null, gstin: null, address: null }],
        /FROM users u LEFT JOIN billing_profiles/,
      );
      pg.respond([{ last_number: 1 }], /invoice_counters/);
      await svc.reconcileCharge('ORD_1');
      expect(sqlOf(/SET state = 'ACTIVE'/)[0].params).toEqual(['SUB_1']);
    });

    it('a different amount than asked is never applied', async () => {
      withCharge(charge({ state: 'REDEEMING' }));
      gw.orderStatus.mockResolvedValue({ state: 'COMPLETED', amount: 100 });
      await svc.reconcileCharge('ORD_1');
      expect(sqlOf(/INSERT INTO invoices/)).toHaveLength(0);
      expect(sqlOf(/UPDATE billing_charges SET state = 'FAILED'/)[0].params[1]).toBe('AMOUNT_MISMATCH');
      expect(sqlOf(/'email.send'/)).toHaveLength(0);
    });

    it('failed, pending, given up, and unreachable', async () => {
      withCharge(charge({ state: 'REDEEMING', attempt: RENEWAL_ATTEMPTS }));
      gw.orderStatus.mockResolvedValue({ state: 'FAILED', paymentDetails: [{ state: 'FAILED', errorCode: 'INSUFFICIENT_FUNDS' }] });
      pg.respond([{}], /UPDATE billing_charges SET state = 'FAILED'/);
      pg.respond([{ email: 'u@x.test', current_period_end: new Date('2026-12-31T00:00:00Z') }], /FROM users u LEFT JOIN subscriptions/);
      await svc.reconcileCharge('ORD_1');
      const mail = JSON.parse(sqlOf(/'email.send'/).at(-1)!.params[0] as string);
      expect(mail.subject).toBe('ApexMonitor PRO could not be renewed');
      expect(mail.text).toContain('INSUFFICIENT_FUNDS');
      expect(mail.text).toContain('31 December 2026');

      withCharge(charge({ state: 'REDEEMING' }));
      gw.orderStatus.mockResolvedValue({ state: 'PENDING' });
      await svc.reconcileCharge('ORD_1');
      expect(sqlOf(/SET next_check_at/).at(-1)!.params[2]).toBe('REDEEMING');

      withCharge(charge({ state: 'REDEEMING', created_at: new Date(Date.now() - 5 * 86_400_000) }));
      pg.respond([{ email: 'u@x.test', current_period_end: null }], /FROM users u LEFT JOIN subscriptions/);
      await svc.reconcileCharge('ORD_1');
      expect(sqlOf(/UPDATE billing_charges SET state = 'FAILED'/).at(-1)!.params[1]).toBe('STATUS_TIMEOUT');

      withCharge(charge({ kind: 'SETUP', state: 'PENDING', created_at: new Date(Date.now() - 3 * 3600_000) }));
      await svc.reconcileCharge('ORD_1');
      expect(sqlOf(/UPDATE billing_charges SET state = 'FAILED'/).at(-1)!.params[1]).toBe('SETUP_EXPIRED');

      withCharge(charge({ state: 'REDEEMING' }));
      gw.orderStatus.mockRejectedValue(gatewayError(500));
      const before = sqlOf(/SET next_check_at/).length;
      await svc.reconcileCharge('ORD_1');
      expect(sqlOf(/SET next_check_at/).length).toBe(before + 1);

      withCharge(charge({ state: 'REDEEMING' }));
      gw.orderStatus.mockRejectedValue(gatewayError(404, 'ORDER_NOT_FOUND'));
      pg.respond([{ email: 'u@x.test', current_period_end: null }], /FROM users u LEFT JOIN subscriptions/);
      await svc.reconcileCharge('ORD_1');
      expect(sqlOf(/UPDATE billing_charges SET state = 'FAILED'/).at(-1)!.params[1]).toBe('ORDER_NOT_FOUND');
    });

    it('a charge we gave up on is still applied if PhonePe later says it was paid', async () => {
      withCharge(charge({ state: 'FAILED' }));
      gw.orderStatus.mockResolvedValue({ state: 'FAILED' });
      await svc.reconcileCharge('ORD_1', { evenIfFinal: true });
      expect(sqlOf(/SET state = 'COMPLETED'/)).toHaveLength(0);

      withCharge(charge({ state: 'FAILED' }));
      gw.orderStatus.mockResolvedValue({ state: 'COMPLETED', amount: 299900 });
      await svc.reconcileCharge('ORD_1', { evenIfFinal: true });
      expect(sqlOf(/SET state = 'COMPLETED'/)[0].sql).toContain("state <> 'COMPLETED'");
    });
  });

  describe('webhooks and mandate sync', () => {
    it('routes by order or subscription and ignores the rest', async () => {
      expect(await svc.onWebhook({ event: 'x', payload: {} })).toBe('ignored');
      expect(await svc.onWebhook({ event: 'subscription.redemption.order.completed', payload: { merchantOrderId: 'ORD_unknown' } })).toBe(
        'ignored',
      );
      pg.respond([{ '?column?': 1 }], /SELECT 1 FROM billing_charges/);
      withCharge(charge({ state: 'COMPLETED' }));
      expect(await svc.onWebhook({ event: 'subscription.redemption.order.completed', payload: { merchantOrderId: 'ORD_1' } })).toBe(
        'handled',
      );
      expect(await svc.onWebhook({ event: 'subscription.paused', payload: { merchantSubscriptionId: 'SUB_unknown' } })).toBe('ignored');
      pg.respond([{ user_id: USER, state: 'SETUP_PENDING' }], /SELECT user_id, state FROM billing_mandates/);
      expect(
        await svc.onWebhook({ event: 'checkout.order.completed', payload: { paymentFlow: { merchantSubscriptionId: 'SUB_1' } } }),
      ).toBe('handled');
      expect(gw.subscriptionStatus).not.toHaveBeenCalled(); // the setup order decides a pending mandate
    });

    it('sync: same state only records PhonePe’s; a revocation ends it, drops pending debits and emails', async () => {
      pg.respond([{ user_id: USER, state: 'CANCEL_REQUESTED' }], /SELECT user_id, state FROM billing_mandates/);
      gw.subscriptionStatus.mockResolvedValue({ state: 'CANCEL_IN_PROGRESS' });
      await svc.syncMandate('SUB_1');
      expect(sqlOf(/SET gateway_state = \$2 WHERE/)[0].params).toEqual(['SUB_1', 'CANCEL_IN_PROGRESS']);

      pg.respond([{ user_id: USER, state: 'ACTIVE' }], /SELECT user_id, state FROM billing_mandates/);
      gw.subscriptionStatus.mockResolvedValue({ state: 'REVOKED' });
      pg.respond([{}], /SET state = \$2, gateway_state/);
      pg.respond([{ email: 'u@x.test', current_period_end: new Date('2026-12-31T00:00:00Z') }], /FROM users u LEFT JOIN subscriptions/);
      await svc.syncMandate('SUB_1');
      expect(sqlOf(/gateway_code = \$2, completed_at/).at(-1)!.params).toEqual(['SUB_1', 'MANDATE_REVOKED']);
      const mail = JSON.parse(sqlOf(/'email.send'/).at(-1)!.params[0] as string);
      expect(mail.text).toContain('turned off in your UPI app');

      pg.respond([{ user_id: USER, state: 'ACTIVE' }], /SELECT user_id, state FROM billing_mandates/);
      gw.subscriptionStatus.mockResolvedValue({ state: 'EXPIRED' });
      pg.respond([{}], /SET state = \$2, gateway_state/);
      pg.respond([{ email: 'u@x.test', current_period_end: null }], /FROM users u LEFT JOIN subscriptions/);
      await svc.syncMandate('SUB_1');
      expect(JSON.parse(sqlOf(/'email.send'/).at(-1)!.params[0] as string).text).toContain('expired');

      pg.respond([{ user_id: USER, state: 'ACTIVE' }], /SELECT user_id, state FROM billing_mandates/);
      gw.subscriptionStatus.mockResolvedValue({ state: 'PAUSED' });
      pg.respond([{}], /SET state = \$2, gateway_state/);
      const mails = sqlOf(/'email.send'/).length;
      await svc.syncMandate('SUB_1');
      expect(sqlOf(/'email.send'/)).toHaveLength(mails); // pausing is the user's choice: no email
    });
  });

  it('tick starts due renewals (skipping one another replica started) and checks due charges', async () => {
    pg.respond(
      [
        { merchant_subscription_id: 'SUB_1', user_id: USER, amount_paise: 299900, attempt: 1 },
        { merchant_subscription_id: 'SUB_2', user_id: 'usr_2', amount_paise: 299900, attempt: 2 },
      ],
      /FROM billing_mandates m/,
    );
    pg.respond([{ merchant_order_id: 'ORD_due' }], /next_check_at <= \$1/);
    pg.respond([{ merchant_subscription_id: 'SUB_C' }], /state = 'CANCEL_REQUESTED' LIMIT/);
    const restore = failOnce(/INSERT INTO billing_charges/, Object.assign(new Error('dup'), { code: '23505' }), 2);
    try {
      expect(await svc.tick()).toEqual({ renewals: 1, checked: 1 });
    } finally {
      restore();
    }
    const insert = sqlOf(/INSERT INTO billing_charges/)[0];
    expect(insert.sql).toContain('s.current_period_end'); // copied in SQL, microseconds intact
    const boom = failOnce(/INSERT INTO billing_charges/, new Error('disk full'));
    pg.respond([{ merchant_subscription_id: 'SUB_3', user_id: 'usr_3', amount_paise: 299900, attempt: 1 }], /FROM billing_mandates m/);
    try {
      await expect(svc.tick()).rejects.toThrow('disk full');
    } finally {
      boom();
    }
  });

  it('summary: plan, live mandate, last renewal, profile and invoices', async () => {
    pg.respond(
      [{ state: 'ACTIVE', amount_paise: 299900, created_at: new Date(), activated_at: new Date() }],
      /FROM billing_mandates WHERE user_id/,
    );
    pg.respond(
      [{ tier: 'PRO', current_period_end: new Date('2026-12-31T00:00:00Z'), payment_status: 'PAST_DUE' }],
      /FROM subscriptions WHERE user_id/,
    );
    pg.respond(
      [{ state: 'FAILED', amount_paise: 299900, redeem_after: null, attempt: 2, gateway_code: 'INSUFFICIENT_FUNDS' }],
      /kind = 'RENEWAL' ORDER BY/,
    );
    pg.respond([{ legal_name: 'Acme', gstin: null, address: null, state_code: '27' }], /FROM billing_profiles/);
    pg.respond(
      [{ number: 'AM/26-27/000001', issued_at: new Date(), total_paise: 299900, period_end: new Date() }],
      /FROM invoices WHERE user_id/,
    );
    const s = await svc.summary(USER);
    expect(s).toMatchObject({
      autopayAvailable: true,
      price: { amountPaise: 299900, periodDays: 30, gstIncluded: true },
      plan: { tier: 'PRO', paymentStatus: 'PAST_DUE' },
      lastRenewal: { state: 'FAILED', attempt: 2, failureCode: 'INSUFFICIENT_FUNDS' },
      profile: { legalName: 'Acme', stateCode: '27' },
    });
    expect(s.invoices[0].number).toBe('AM/26-27/000001');
  });
});

describe('BillingWorker', () => {
  it('one replica per pass; errors are logged, not thrown', async () => {
    const tick = vi.fn(async () => ({ renewals: 0, checked: 0 }));
    const worker = new BillingWorker({ tick } as unknown as InstanceType<typeof AutopayService>);
    redis.store.delete('billing:tick');
    expect(await worker.runOnce()).toBe(true);
    expect(await worker.runOnce()).toBe(false); // lock held
    redis.store.delete('billing:tick');
    tick.mockRejectedValueOnce(new Error('db down'));
    expect(await worker.runOnce()).toBe(false);
    expect(worker.isBusy()).toBe(false);
    vi.useFakeTimers();
    try {
      redis.store.delete('billing:tick');
      worker.start();
      worker.stop();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('AutopayController', () => {
  const c = new AutopayController();
  const app = appWith((a) => {
    a.use((req, _res, next) => {
      (req as unknown as { user: { id: string } }).user = { id: USER };
      next();
    });
    const wrap = (fn: (req: never, res: never) => Promise<void>) => (req: never, res: never, next: (e: unknown) => void) =>
      fn(req, res).catch(next);
    a.get('/summary', wrap(c.summary));
    a.put('/profile', wrap(c.saveProfile));
    a.post('/autopay', wrap(c.start));
    a.post('/autopay/cancel', wrap(c.cancel));
    a.get('/invoices/:number', wrap(c.invoice));
    a.post('/webhook', wrap(c.webhook));
  });

  it('profile: validates the GSTIN and takes the state from it', async () => {
    expect(
      (
        await request(await app)
          .put('/profile')
          .send({ legalName: 'A' })
      ).status,
    ).toBe(400);
    expect(
      (
        await request(await app)
          .put('/profile')
          .send({ legalName: 'Acme', gstin: 'x' })
      ).status,
    ).toBe(400);
    expect(
      (
        await request(await app)
          .put('/profile')
          .send({ legalName: 'Acme', stateCode: '7' })
      ).status,
    ).toBe(400);
    const res = await request(await app)
      .put('/profile')
      .send({ legalName: 'Acme', gstin: '27aapfa1234b1z9', stateCode: '29', address: '' });
    expect(res.status).toBe(200);
    expect(res.body.data.profile).toEqual({ legalName: 'Acme', gstin: '27AAPFA1234B1Z9', stateCode: '27', address: null });
  });

  it('invoices: 404 for one that is not yours, the stored copy otherwise', async () => {
    expect((await request(await app).get('/invoices/AM%2F26-27%2F000001')).status).toBe(404);
    expect((await request(await app).get('/invoices/nope')).status).toBe(400);
    pg.respond(
      [
        {
          number: 'AM/26-27/000001',
          issued_at: new Date(),
          description: 'PRO',
          period_start: new Date(),
          period_end: new Date(),
          seller: { name: 'S', gstin: '29ABCDE1234F1Z5' },
          buyer: { name: 'B' },
          taxable_paise: 254153,
          cgst_paise: 22873,
          sgst_paise: 22874,
          igst_paise: 0,
          total_paise: 299900,
        },
      ],
      /FROM invoices WHERE user_id = \$1 AND number/,
    );
    const res = await request(await app).get('/invoices/AM%2F26-27%2F000001');
    expect(res.body.data).toMatchObject({ number: 'AM/26-27/000001', totalPaise: 299900, taxInvoice: true });
  });

  it('start, cancel, summary go through the service', async () => {
    gw.setup.mockResolvedValue({ redirectUrl: 'https://pay' });
    expect((await request(await app).post('/autopay')).body.data.url).toBe('https://pay');
    expect((await request(await app).post('/autopay/cancel')).status).toBe(409);
    expect((await request(await app).get('/summary')).body.data.plan.tier).toBe('FREE');
  });

  it('webhook: 401 without the right credentials, 503 when AutoPay is off', async () => {
    expect(
      (
        await request(await app)
          .post('/webhook')
          .send({ event: 'x' })
      ).status,
    ).toBe(401);
    const good = crypto.createHash('sha256').update('hook-user:hook-pass').digest('hex');
    const ok = await request(await app)
      .post('/webhook')
      .set('authorization', good)
      .send({ event: 'x', payload: {} });
    expect(ok.body.data.outcome).toBe('ignored');
    const saved = config.PHONEPE_CLIENT_ID;
    config.PHONEPE_CLIENT_ID = undefined;
    try {
      expect(
        (
          await request(await app)
            .post('/webhook')
            .set('authorization', good)
            .send({})
        ).status,
      ).toBe(503);
    } finally {
      config.PHONEPE_CLIENT_ID = saved;
    }
  });
});
