import crypto from 'crypto';
import { config, isAutopayEnabled } from '@config';

/**
 * PhonePe PG v2 AutoPay (UPI mandates), Standard Checkout, called over REST.
 * Flow: setup (the first debit authorises the mandate) → for each renewal: notify, wait ≥ 24 h,
 * redeem → order status. Status APIs are the source of truth; webhooks only tell us when to look.
 * Reference: developer.phonepe.com/payment-gateway/autopay/standard-checkout.
 */
export const PHONEPE_V2_URLS = {
  sandbox: {
    token: 'https://api-preprod.phonepe.com/apis/pg-sandbox/v1/oauth/token',
    checkout: 'https://api-preprod.phonepe.com/apis/pg-sandbox/checkout/v2',
  },
  production: {
    token: 'https://api.phonepe.com/apis/identity-manager/v1/oauth/token',
    checkout: 'https://api.phonepe.com/apis/pg/checkout/v2',
  },
} as const;

/** Order state (setup orders and redemptions). */
export type OrderState = 'PENDING' | 'COMPLETED' | 'FAILED';

/** Mandate state as PhonePe reports it. */
export type GatewaySubscriptionState =
  | 'ACTIVATION_IN_PROGRESS'
  | 'ACTIVE'
  | 'EXPIRED'
  | 'FAILED'
  | 'CANCEL_IN_PROGRESS'
  | 'CANCELLED'
  | 'REVOKE_IN_PROGRESS'
  | 'REVOKED'
  | 'PAUSE_IN_PROGRESS'
  | 'PAUSED'
  | 'UNPAUSE_IN_PROGRESS';

export class PhonePeApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'PhonePeApiError';
  }
  /** Network errors, 429 and 5xx are worth retrying; other 4xx are not. */
  get retryable(): boolean {
    return this.status === 0 || this.status === 429 || this.status >= 500;
  }
}

/** PhonePe ids: up to 63 characters of letters, digits, `_` and `-`. */
export const newMerchantId = (prefix: 'SUB' | 'ORD'): string => `${prefix}_${Date.now()}_${crypto.randomBytes(10).toString('hex')}`;

let cachedToken: { token: string; refreshAt: number } | null = null;
export function resetPhonePeTokenForTests(): void {
  cachedToken = null;
}

function urls() {
  if (!isAutopayEnabled()) throw new Error('BILLING_NOT_CONFIGURED');
  return PHONEPE_V2_URLS[config.PHONEPE_ENV];
}

async function token(): Promise<string> {
  if (cachedToken && Date.now() < cachedToken.refreshAt) return cachedToken.token;
  const form = new URLSearchParams({
    client_id: config.PHONEPE_CLIENT_ID as string,
    client_version: String(config.PHONEPE_CLIENT_VERSION),
    client_secret: config.PHONEPE_CLIENT_SECRET as string,
    grant_type: 'client_credentials',
  });
  const res = await send(urls().token, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form });
  const body = (await res.json()) as { access_token?: string; expires_at?: number };
  if (!body.access_token) throw new PhonePeApiError(res.status, 'NO_TOKEN', 'PhonePe returned no access token');
  // Refresh a minute before expiry (expires_at is epoch seconds); 10 minutes if it isn't given.
  const refreshAt = body.expires_at ? body.expires_at * 1000 - 60_000 : Date.now() + 10 * 60_000;
  cachedToken = { token: body.access_token, refreshAt };
  return body.access_token;
}

async function send(url: string, init: RequestInit): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(15_000) });
  } catch (error) {
    throw new PhonePeApiError(0, 'NETWORK', `PhonePe unreachable: ${(error as Error).message}`);
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { code?: string; message?: string };
    if (res.status === 401) cachedToken = null; // token revoked or expired early
    throw new PhonePeApiError(res.status, body.code ?? `HTTP_${res.status}`, body.message ?? `PhonePe answered ${res.status}`);
  }
  return res;
}

async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const res = await send(`${urls().checkout}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `O-Bearer ${await token()}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return (res.status === 204 ? {} : await res.json()) as T;
}

export const PhonePeAutopay = {
  /** Creates the mandate; the user authorises it (and pays the first period) at `redirectUrl`. */
  setup(input: { merchantOrderId: string; merchantSubscriptionId: string; amountPaise: number; redirectUrl: string }) {
    return call<{ orderId: string; state: string; redirectUrl: string; expireAt?: number }>('POST', '/pay', {
      merchantOrderId: input.merchantOrderId,
      amount: input.amountPaise,
      expireAfter: 3600,
      paymentFlow: {
        type: 'SUBSCRIPTION_CHECKOUT_SETUP',
        merchantUrls: { redirectUrl: input.redirectUrl },
        subscriptionDetails: {
          subscriptionType: 'RECURRING',
          merchantSubscriptionId: input.merchantSubscriptionId,
          authWorkflowType: 'TRANSACTION',
          amountType: 'FIXED',
          maxAmount: input.amountPaise,
          frequency: 'ON_DEMAND', // we decide when to debit (every 30 days); the amount is fixed
        },
      },
    });
  },

  /** Pre-debit notice. Redeem no sooner than 24 h later. */
  notify(input: { merchantOrderId: string; merchantSubscriptionId: string; amountPaise: number }) {
    return call<{ orderId: string; state: string; expireAt?: number }>('POST', '/subscriptions/notify', {
      merchantOrderId: input.merchantOrderId,
      amount: input.amountPaise,
      paymentFlow: {
        type: 'SUBSCRIPTION_CHECKOUT_REDEMPTION',
        merchantSubscriptionId: input.merchantSubscriptionId,
        redemptionRetryStrategy: 'STANDARD', // PhonePe retries a failed debit for up to 48 h
        autoDebit: false,
      },
    });
  },

  redeem(merchantOrderId: string) {
    return call<{ transactionId?: string; state: string }>('POST', '/subscriptions/redeem', { merchantOrderId });
  },

  orderStatus(merchantOrderId: string) {
    return call<{
      state: OrderState;
      amount?: number;
      errorCode?: string;
      detailedErrorCode?: string;
      paymentDetails?: Array<{ state: string; errorCode?: string }>;
    }>('GET', `/order/${encodeURIComponent(merchantOrderId)}/status`);
  },

  subscriptionStatus(merchantSubscriptionId: string) {
    return call<{ state: GatewaySubscriptionState }>('GET', `/subscriptions/${encodeURIComponent(merchantSubscriptionId)}/status`);
  },

  cancel(merchantSubscriptionId: string) {
    return call<Record<string, never>>('POST', `/subscriptions/${encodeURIComponent(merchantSubscriptionId)}/cancel`);
  },
};

/**
 * Webhooks carry `Authorization: SHA256(username:password)` (hex) for the credentials set on the
 * PhonePe dashboard. Compared in constant time; an optional "SHA256 " prefix and case are ignored.
 */
export function verifyAutopayWebhook(authorization: string | undefined): boolean {
  if (!authorization || !config.PHONEPE_WEBHOOK_USERNAME || !config.PHONEPE_WEBHOOK_PASSWORD) return false;
  const expected = Buffer.from(
    crypto.createHash('sha256').update(`${config.PHONEPE_WEBHOOK_USERNAME}:${config.PHONEPE_WEBHOOK_PASSWORD}`).digest('hex'),
  );
  const given = Buffer.from(
    authorization
      .trim()
      .replace(/^sha256\s+/i, '')
      .toLowerCase(),
  );
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}
