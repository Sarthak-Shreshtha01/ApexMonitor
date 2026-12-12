import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import http from 'http';
import { AddressInfo } from 'net';
import crypto from 'crypto';
import request from 'supertest';
import { io as ioClient, Socket } from 'socket.io-client';
import { appWith, FakeChannel, FakePg, FakeRedis, PROJECT_A, PROJECT_B, project, fakeRabbit } from '../../helpers/fakes';

const redis = new FakeRedis();
const pg = new FakePg();
const channel = new FakeChannel();
vi.mock('@infrastructure/redis', () => ({ getRedis: () => redis }));
vi.mock('@infrastructure/db/postgres', () => ({ getPg: () => pg }));
const emailCheck = { verified: true };
vi.mock('@shared/auth/email-verified', () => ({
  requireVerifiedEmail: (_req: unknown, _res: unknown, next: (e?: unknown) => void) =>
    next(emailCheck.verified ? undefined : new Error('EMAIL_NOT_VERIFIED')),
  assertEmailVerified: async () => {
    if (!emailCheck.verified) throw new Error('EMAIL_NOT_VERIFIED');
  },
}));
vi.mock('@infrastructure/rabbitmq', async (importOriginal) => ({ ...(await importOriginal<object>()), ...fakeRabbit(channel) }));

const listProjects = vi.fn(async () => [project(PROJECT_A)]);
vi.mock('@modules/users/user.service', () => ({
  UserService: class {
    listProjects = listProjects;
  },
}));

let mongoState = 1;
vi.mock('mongoose', () => ({
  default: {
    connection: {
      get readyState() {
        return mongoState;
      },
    },
  },
}));

const { WebSocketService } = await import('@modules/websocket');
const { eventBus } = await import('@events/event-bus');
const { signAccessToken, signRefreshToken } = await import('@shared/auth/tokens');
const { PlatformController } = await import('@shared/http/platform-controller');
const { billingRouter } = await import('@modules/billing/billing.router');
const { BillingService } = await import('@modules/billing/billing.service');
const { PhonePeUtils } = await import('@shared/utils/phonepe.utils');
const { config } = await import('@config');

const user = { id: 'usr_1', email: 'u@example.test' };

describe('WebSocketService', () => {
  let server: http.Server;
  let url: string;
  const sockets: Socket[] = [];

  beforeAll(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    server = http.createServer();
    new WebSocketService(server);
    await new Promise<void>((r) => server.listen(0, r));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    sockets.forEach((s) => s.close());
    await new Promise((r) => server.close(r));
  });

  function join(token: string | undefined, projectId: string): Promise<{ event: string; payload: any; socket: Socket }> {
    const socket = ioClient(url, { transports: ['websocket'], reconnection: false, forceNew: true });
    sockets.push(socket);
    return new Promise((resolve) => {
      socket.on('connect', () => socket.emit('join', { projectId, token }));
      socket.on('join:ok', (payload) => resolve({ event: 'join:ok', payload, socket }));
      socket.on('join:error', (payload) => resolve({ event: 'join:error', payload, socket }));
    });
  }

  it('lets members join with an access token', async () => {
    const r = await join(signAccessToken(user), PROJECT_A);
    expect(r.event).toBe('join:ok');
    expect(r.payload).toEqual({ projectId: PROJECT_A, userId: user.id });
  });

  it('KI-3: rejects refresh tokens', async () => {
    const r = await join(signRefreshToken(user), PROJECT_A);
    expect(r).toMatchObject({ event: 'join:error', payload: { message: 'Unauthorized websocket join' } });
  });

  it('rejects missing/garbage tokens and non-member projects', async () => {
    expect((await join(undefined, PROJECT_A)).event).toBe('join:error');
    expect((await join('garbage', PROJECT_A)).event).toBe('join:error');
    expect((await join(signAccessToken(user), PROJECT_B)).payload.message).toBe('No access to this project');
  });

  it('broadcasts pulse:live every 2s: the live window, firing alerts and the latest insight', async () => {
    const { recordLiveTraffic, LIVE_BUCKET_SECONDS } = await import('@shared/live/live-window');
    // a full bucket that has completed (10 s ago), so it counts in the headline numbers
    await recordLiveTraffic(
      redis as never,
      PROJECT_A,
      [
        { method: 'GET', endpoint: '/a', statusCode: 200, latencyMs: 40 },
        { method: 'GET', endpoint: '/a', statusCode: 500, latencyMs: 60 },
      ],
      Date.now() - LIVE_BUCKET_SECONDS * 1000,
    );
    pg.respond([{ n: 2 }], /FROM alert_rules/);
    eventBus.emit('anomaly.detected', { projectId: PROJECT_A, endpoint: '/a', type: 'latency_spike', meta: { message: 'spike' } });
    const { socket } = await join(signAccessToken(user), PROJECT_A);
    const pulse: any = await new Promise((r) => socket.once('pulse:live', r));
    expect(pulse).toMatchObject({ type: 'pulse:live', projectId: PROJECT_A });
    expect(pulse.data).toMatchObject({ rps: 0.2, errorRate: 50, avgLatencyMs: 50, activeAlerts: 2, bucketSeconds: 5, windowSeconds: 10 });
    expect(pulse.data.series).toHaveLength(60);
    expect(pulse.data.topEndpoints).toEqual([{ endpoint: 'GET /a', requests: 2, rps: 0.03, errorRate: 50, avgMs: 50 }]);
    expect(pulse.data.latestInsight).toMatchObject({ type: 'latency_spike', endpoint: '/a', message: 'spike' });
  }, 10_000);
});

describe('PlatformController', () => {
  const controller = new PlatformController();
  const app = appWith((a) => {
    a.get('/health', controller.health);
    a.get('/ready', controller.ready);
    a.get('/metrics/system', controller.metrics);
    a.get('/status', controller.status);
  });
  beforeEach(async () => {
    mongoState = 1;
    (await import('@shared/http/platform-controller')).resetStatusCacheForTests();
    redis.store.set('alerts:last-pass', String(Date.now()));
  });

  const statusOf = async () => {
    const res = await request(await app).get('/status');
    expect(res.status).toBe(200); // a status page always answers; the body says what is wrong
    const byId = Object.fromEntries(res.body.data.components.map((c: any) => [c.id, c.status]));
    return { overall: res.body.data.status as string, byId, body: res.body.data };
  };

  it('/status: everything operational, and nothing internal is exposed', async () => {
    const { overall, byId, body } = await statusOf();
    expect(overall).toBe('operational');
    expect(byId).toEqual({ app: 'operational', ingest: 'operational', alerts: 'operational', notifications: 'operational' });
    expect(JSON.stringify(body)).not.toMatch(/queue|messageCount|memory|uptime/i);
  });

  it('/status: stalled alert loop, late notifications and a missing consumer are "degraded"', async () => {
    redis.store.set('alerts:last-pass', String(Date.now() - 4 * 60_000));
    pg.respond([{ age: '400' }], /FROM outbox/);
    channel.checkQueue.mockImplementationOnce(async (queue: string) => ({ queue, messageCount: 0, consumerCount: 0 }));
    const { overall, byId } = await statusOf();
    expect(byId).toEqual({ app: 'operational', ingest: 'degraded', alerts: 'degraded', notifications: 'degraded' });
    expect(overall).toBe('degraded');
  });

  it('/status: a dead database makes the app "down", and the answer is cached for 15 s', async () => {
    mongoState = 0;
    const first = await statusOf();
    expect(first.byId.app).toBe('down');
    expect(first.overall).toBe('down');
    mongoState = 1;
    expect((await statusOf()).overall).toBe('down'); // cached
    (await import('@shared/http/platform-controller')).resetStatusCacheForTests();
    expect((await statusOf()).overall).toBe('operational');
  });

  it('/status: no alert pass recorded yet is "degraded"', async () => {
    redis.store.delete('alerts:last-pass');
    expect((await statusOf()).byId.alerts).toBe('degraded');
  });

  it('/health is always 200', async () => {
    const res = await request(await app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('ok');
  });

  it('/ready is 200 when all services are up and reports queue depth', async () => {
    const res = await request(await app).get('/ready');
    expect(res.status).toBe(200);
    expect(res.body.data.ready).toBe(true);
    expect(res.body.data.snapshot.queues.map((q: any) => q.queue)).toEqual([
      'raw_log_queue',
      'aggregation_queue',
      'anomaly_queue',
      'rum_queue',
      'raw_log_dlq',
      'aggregation_dlq',
      'anomaly_dlq',
      'rum_dlq',
    ]);
  });

  it('/ready is 503 while the process is shutting down (KI-21)', async () => {
    const lifecycle = await import('@shared/lifecycle');
    lifecycle.markShuttingDown();
    try {
      const res = await request(await app).get('/ready');
      expect(res.status).toBe(503);
      expect(res.body.message).toBe('Shutting down');
    } finally {
      lifecycle.resetLifecycleForTests();
    }
  });

  it('/ready is 503 when a dependency is down', async () => {
    mongoState = 0;
    expect((await request(await app).get('/ready')).status).toBe(503);
    mongoState = 1;
    redis.ping.mockRejectedValueOnce(new Error('down'));
    const res = await request(await app).get('/ready');
    expect(res.status).toBe(503);
    expect(res.body.data.snapshot.services.redis).toBe('down');
    pg.connect.mockRejectedValueOnce(new Error('down'));
    expect((await request(await app).get('/ready')).body.data.snapshot.services.postgres).toBe('down');
  });

  it('/metrics/system reports zeros for queues that cannot be inspected', async () => {
    channel.checkQueue.mockRejectedValueOnce(new Error('404'));
    const res = await request(await app).get('/metrics/system');
    expect(res.status).toBe(200);
    expect(res.body.data.queues[0]).toEqual({ queue: 'raw_log_queue', messageCount: 0, consumerCount: 0 });
    expect(typeof res.body.data.uptimeSeconds).toBe('number');
  });
});

describe('billing', () => {
  const SALT = '099eb0cd-02cf-4e2a-8aca-3e6c6aff0399';
  const sign = (b64: string) =>
    `${crypto
      .createHash('sha256')
      .update(b64 + SALT)
      .digest('hex')}###1`;
  const app = appWith((a) => a.use('/billing', billingRouter));

  it('checkout requires auth', async () => {
    expect((await request(await app).post('/billing/checkout')).status).toBe(401);
  });

  it('generateCheckoutPayload signs the payload with the X-VERIFY checksum', () => {
    const { base64Payload, checksum, url } = PhonePeUtils.generateCheckoutPayload('TX_1_ab', 'usr_abc', 299900, 'http://x');
    const payload = JSON.parse(Buffer.from(base64Payload, 'base64').toString());
    expect(payload).toMatchObject({
      merchantTransactionId: 'TX_1_ab',
      amount: 299900,
      redirectUrl: 'http://x',
      paymentInstrument: { type: 'PAY_PAGE' },
    });
    expect(checksum).toBe(`${crypto.createHash('sha256').update(`${base64Payload}/pg/v1/pay${SALT}`).digest('hex')}###1`);
    expect(url).toContain('phonepe.com');
  });

  it('verifyWebhookSignature accepts valid and rejects tampered signatures', () => {
    const b64 = Buffer.from('{"a":1}').toString('base64');
    expect(PhonePeUtils.verifyWebhookSignature(b64, sign(b64))).toBe(true);
    expect(PhonePeUtils.verifyWebhookSignature(b64, sign(`${b64}x`))).toBe(false);
  });

  it('webhook: 400 without signature/payload', async () => {
    expect(
      (
        await request(await app)
          .post('/billing/webhook/phonepe')
          .send({})
      ).status,
    ).toBe(400);
  });

  const send = async (payload: unknown) => {
    const b64 = Buffer.from(JSON.stringify(payload)).toString('base64');
    return request(await app)
      .post('/billing/webhook/phonepe')
      .set('x-verify', sign(b64))
      .send({ response: b64 });
  };

  it('webhook: PAYMENT_SUCCESS upgrades the user recorded for that transaction, invoices it and clears the tier cache (KI-36)', async () => {
    pg.calls = [];
    const realUserId = `usr_${'a'.repeat(32)}`; // 36 chars, as generated by the users module
    redis.store.set(`tier:${realUserId}`, 'FREE');
    pg.respond([{ user_id: realUserId, amount_paise: 299900 }], /UPDATE billing_checkouts/);
    pg.respond(
      [{ period_start: new Date('2026-12-01T00:00:00Z'), period_end: new Date('2026-12-31T00:00:00Z') }],
      /UPDATE subscriptions SET/,
    );
    pg.respond([{ email: 'u@example.test', name: 'U', legal_name: null, gstin: null, address: null, state_code: null }], /FROM users u/);
    pg.respond([{ last_number: 7 }], /invoice_counters/);
    const res = await send({ code: 'PAYMENT_SUCCESS', data: { merchantTransactionId: 'TX1', amount: 299900 } });
    expect(res.status).toBe(200);
    const sqls = pg.calls.map((c) => c.sql.trim().split(/\s+/).slice(0, 2).join(' '));
    expect(sqls[0]).toBe('BEGIN');
    expect(sqls.at(-1)).toBe('COMMIT');
    const claim = pg.calls.find((c) => c.sql.includes('UPDATE billing_checkouts'))!;
    expect(claim.sql).toContain("WHERE merchant_transaction_id = $1 AND status = 'PENDING' AND amount_paise = $3");
    expect(claim.params).toEqual(['TX1', 'PAYMENT_SUCCESS', 299900]);
    const upgrade = pg.calls.find((c) => c.sql.includes('UPDATE subscriptions SET'))!;
    expect(upgrade.params).toEqual([realUserId, 'TX1', 30]);
    expect(upgrade.sql).toMatch(/current_period_end = GREATEST\(COALESCE\(current_period_end, NOW\(\)\), NOW\(\)\)/);
    const invoice = pg.calls.find((c) => c.sql.includes('INSERT INTO invoices'))!;
    expect(invoice.params[0]).toMatch(/^AM\/\d{2}-\d{2}\/000007$/);
    expect(invoice.params[2]).toBe('TX1');
    expect(redis.store.has(`tier:${realUserId}`)).toBe(false);
  });

  it('webhook: an unknown, replayed or wrong-amount transaction changes no cache and still answers 200', async () => {
    redis.store.set('tier:usr_someone', 'FREE');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const res = await send({ code: 'PAYMENT_SUCCESS', data: { merchantTransactionId: 'TX_unknown', amount: 1 } });
    expect(res.status).toBe(200);
    expect(redis.store.get('tier:usr_someone')).toBe('FREE');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('TX_unknown'));
  });

  it('webhook: never trusts a user id sent by the gateway', async () => {
    pg.calls = [];
    await send({ code: 'PAYMENT_SUCCESS', data: { merchantTransactionId: 'TX2', merchantUserId: 'usr_attacker', amount: 299900 } });
    expect(pg.calls.flatMap((c) => c.params)).not.toContain('usr_attacker');
  });

  it('webhook: failure codes mark the pending checkout FAILED; PAYMENT_PENDING and missing ids change nothing', async () => {
    pg.calls = [];
    await send({ code: 'PAYMENT_ERROR', data: { merchantTransactionId: 'TX3' } });
    expect(pg.calls).toHaveLength(1);
    expect(pg.calls[0].sql).toContain('SET status = $2');
    expect(pg.calls[0].params).toEqual(['TX3', 'FAILED', 'PAYMENT_ERROR']);
    pg.calls = [];
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await send({ code: 'PAYMENT_PENDING', data: { merchantTransactionId: 'TX4' } });
    await send({ code: 'PAYMENT_ERROR', data: {} });
    expect(pg.calls).toHaveLength(0);
  });

  it('webhook: an invalid signature is 401, a garbled payload 400 (KI-7)', async () => {
    const b64 = Buffer.from('{}').toString('base64');
    const bad = await request(await app)
      .post('/billing/webhook/phonepe')
      .set('x-verify', 'bad###1')
      .send({ response: b64 });
    expect(bad.status).toBe(401);
    expect(bad.body.error).toBe('UNAUTHORIZED');
    const garbled = 'not-base64-json';
    const res = await request(await app)
      .post('/billing/webhook/phonepe')
      .set('x-verify', sign(garbled))
      .send({ response: garbled });
    expect(res.status).toBe(400);
  });

  describe('configuration (KI-7)', () => {
    const original = { ...config };
    afterEach(() => {
      Object.assign(config, original);
      vi.unstubAllGlobals();
    });

    it('checkout needs a confirmed email (403) and records nothing', async () => {
      emailCheck.verified = false;
      try {
        pg.calls = [];
        const token = signAccessToken({ id: 'usr_1', email: 'u@x.test' });
        const res = await request(await app)
          .post('/billing/checkout')
          .set('authorization', `Bearer ${token}`);
        expect(res.status).toBe(403);
        expect(res.body.error).toBe('EMAIL_NOT_VERIFIED');
        expect(pg.calls).toHaveLength(0);
      } finally {
        emailCheck.verified = true;
      }
    });

    it('without PhonePe credentials, checkout and webhook answer 503 and nothing is recorded', async () => {
      Object.assign(config, { PHONEPE_MERCHANT_ID: undefined, PHONEPE_SALT_KEY: undefined });
      pg.calls = [];
      const token = signAccessToken({ id: 'usr_1', email: 'u@x.test' });
      const checkout = await request(await app)
        .post('/billing/checkout')
        .set('authorization', `Bearer ${token}`);
      expect(checkout.status).toBe(503);
      expect(pg.calls).toHaveLength(0);
      const b64 = Buffer.from('{}').toString('base64');
      expect(
        (
          await request(await app)
            .post('/billing/webhook/phonepe')
            .set('x-verify', sign(b64))
            .send({ response: b64 })
        ).status,
      ).toBe(503);
    });

    it('uses the configured merchant, salt and environment; redirects to FRONTEND_URL', async () => {
      Object.assign(config, {
        PHONEPE_MERCHANT_ID: 'M_LIVE',
        PHONEPE_SALT_KEY: 'live-salt',
        PHONEPE_SALT_INDEX: 2,
        PHONEPE_ENV: 'production',
        FRONTEND_URL: 'https://app.example',
      });
      const fetchMock = vi.fn(
        async () =>
          new Response(JSON.stringify({ success: true, data: { instrumentResponse: { redirectInfo: { url: 'https://pay/x' } } } })),
      );
      vi.stubGlobal('fetch', fetchMock);
      await new BillingService().createCheckoutSession('usr_1');
      const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit & { headers: Record<string, string> }];
      expect(url).toBe('https://api.phonepe.com/apis/hermes/pg/v1/pay');
      expect(init.headers['X-MERCHANT-ID']).toBe('M_LIVE');
      const b64 = JSON.parse(String(init.body)).request;
      const payload = JSON.parse(Buffer.from(b64, 'base64').toString());
      expect(payload.merchantId).toBe('M_LIVE');
      expect(payload.redirectUrl).toBe(`https://app.example/billing?checkout=${payload.merchantTransactionId}`);
      expect(init.headers['X-VERIFY']).toBe(
        `${crypto
          .createHash('sha256')
          .update(`${b64}/pg/v1/pay` + 'live-salt')
          .digest('hex')}###2`,
      );
      expect(PhonePeUtils.verifyWebhookSignature(b64, sign(b64))).toBe(false); // sandbox salt no longer valid
    });
  });

  it('checkout ids fit PhonePe limits and the gateway never sees the raw user id (KI-36)', () => {
    const userId = `usr_${'a'.repeat(32)}`;
    const tx = PhonePeUtils.newMerchantTransactionId();
    expect(tx.length).toBeLessThanOrEqual(38);
    expect(PhonePeUtils.newMerchantTransactionId()).not.toBe(tx);
    const { base64Payload } = PhonePeUtils.generateCheckoutPayload(tx, userId, 1, 'http://x');
    const payload = JSON.parse(Buffer.from(base64Payload, 'base64').toString());
    expect(payload.merchantUserId.length).toBeLessThanOrEqual(34);
    expect(payload.merchantUserId).toBe(PhonePeUtils.merchantUserIdFor(userId)); // stable per user
    expect(base64Payload).not.toContain(Buffer.from(userId).toString('base64').slice(0, 20));
    expect(JSON.stringify(payload)).not.toContain(userId);
  });

  it('createCheckoutSession returns the PhonePe redirect URL or throws', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ success: true, data: { instrumentResponse: { redirectInfo: { url: 'https://pay/x' } } } })),
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ success: false, message: 'nope' })));
    vi.stubGlobal('fetch', fetchMock);
    const service = new BillingService();
    pg.calls = [];
    await expect(service.createCheckoutSession('usr_1')).resolves.toBe('https://pay/x');
    const insert = pg.calls.find((c) => c.sql.includes('INSERT INTO billing_checkouts'))!;
    const [txId, userId, tier, amount] = insert.params as [string, string, string, number];
    expect([userId, tier, amount]).toEqual(['usr_1', 'PRO', 299900]);
    // the transaction id sent to PhonePe is the one we recorded
    const sent = JSON.parse(Buffer.from(JSON.parse(fetchMock.mock.calls[0][1].body).request, 'base64').toString());
    expect(sent.merchantTransactionId).toBe(txId);

    await expect(service.createCheckoutSession('usr_1')).rejects.toThrow('PhonePe Checkout Failed: nope');
    expect(pg.calls.at(-1)!.params).toEqual([expect.stringMatching(/^TX_/), 'FAILED', 'CHECKOUT_REJECTED']);
    vi.unstubAllGlobals();
  });
});
