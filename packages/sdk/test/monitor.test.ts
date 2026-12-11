import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRequestMonitor, type RequestRecord } from '../src/monitor.js';
import { ApexApiError, ApexNetworkError } from '../src/errors.js';

const fakeClient = (impl?: (body: { logs: RequestRecord[] }) => Promise<unknown>) => {
  const batches: RequestRecord[][] = [];
  const batch = vi.fn(async (body: unknown) => {
    const b = body as { logs: RequestRecord[] };
    if (impl) await impl(b);
    batches.push(b.logs);
    return {};
  });
  return { client: { ingest: { batch } } as never, batches, batch };
};

const servers: http.Server[] = [];
afterEach(() => {
  servers.splice(0).forEach((s) => s.close());
  vi.restoreAllMocks();
});

async function serve(handler: http.RequestListener): Promise<string> {
  const server = http.createServer(handler);
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

describe('createRequestMonitor', () => {
  it('records each request (method, path without query, status, latency, time, client) and sends them on flush', async () => {
    const { client, batches } = fakeClient();
    const monitor = createRequestMonitor(client, { flushIntervalMs: 60_000 });
    const base = await serve(
      monitor.wrap((req, res) => {
        res.statusCode = req.url?.startsWith('/missing') ? 404 : 200;
        setTimeout(() => res.end('ok'), 15);
      }),
    );
    await fetch(`${base}/orders?page=2`, { headers: { 'user-agent': 'test-agent', 'x-forwarded-for': '203.0.113.9, 10.0.0.1' } });
    await fetch(`${base}/missing`, { method: 'POST' });
    await vi.waitFor(() => expect(monitor.pending).toBe(2));
    await monitor.flush();

    expect(batches).toHaveLength(1);
    const [a, b] = batches[0];
    expect(a).toMatchObject({ method: 'GET', endpoint: '/orders', statusCode: 200, ip: '203.0.113.9', userAgent: 'test-agent' });
    expect(a.latencyMs).toBeGreaterThanOrEqual(10);
    expect(Date.parse(a.timestamp)).toBeGreaterThan(Date.now() - 5_000);
    expect(b).toMatchObject({ method: 'POST', endpoint: '/missing', statusCode: 404 });
    expect(monitor.pending).toBe(0);
    await monitor.close();
  });

  it('uses the Express route pattern when there is one, so ids do not split an endpoint', () => {
    const { client } = fakeClient();
    const monitor = createRequestMonitor(client, { flushIntervalMs: 60_000 });
    const listeners: Array<() => void> = [];
    const req = { method: 'GET', url: '/42', originalUrl: '/api/orders/42', baseUrl: '/api', headers: {}, route: { path: '/orders/:id' } };
    const res = { statusCode: 200, once: (_e: 'finish', l: () => void) => listeners.push(l) };
    const next = vi.fn();
    monitor.middleware(req, res, next);
    expect(next).toHaveBeenCalledOnce();
    listeners.forEach((l) => l());
    expect(monitor.pending).toBe(1);
    void monitor.close();
  });

  it('skips ignored paths and methods the API does not accept (HEAD)', async () => {
    const { client } = fakeClient();
    const monitor = createRequestMonitor(client, { flushIntervalMs: 60_000, ignore: ['/health', /^\/static\//] });
    const base = await serve(monitor.wrap((_req, res) => res.end()));
    await fetch(`${base}/health`);
    await fetch(`${base}/static/app.js`);
    await fetch(`${base}/x`, { method: 'HEAD' });
    await fetch(`${base}/counted`);
    await vi.waitFor(() => expect(monitor.pending).toBe(1));
    await monitor.close();
  });

  it('sends as soon as a batch is full, in batches of at most batchSize', async () => {
    const { client, batches } = fakeClient();
    const monitor = createRequestMonitor(client, { flushIntervalMs: 60_000, batchSize: 3 });
    const entry = (i: number): RequestRecord => ({
      method: 'GET',
      endpoint: `/${i}`,
      statusCode: 200,
      latencyMs: 1,
      timestamp: new Date().toISOString(),
    });
    for (let i = 0; i < 7; i++) monitor.record(entry(i));
    await monitor.flush();
    await monitor.flush();
    expect(batches.map((b) => b.length)).toEqual([3, 3, 1]);
    await monitor.close();
  });

  it('keeps requests when the API is unreachable and sends them later; drops a batch the API refuses as invalid', async () => {
    let mode: 'down' | 'invalid' | 'up' = 'down';
    const onError = vi.fn();
    const { client, batches } = fakeClient(async () => {
      if (mode === 'down') throw new ApexNetworkError('ECONNREFUSED');
      if (mode === 'invalid') throw new ApexApiError(400, { error: 'VALIDATION_ERROR' }, false);
    });
    const monitor = createRequestMonitor(client, { flushIntervalMs: 60_000, onError });
    monitor.record({ method: 'GET', endpoint: '/a', statusCode: 200, latencyMs: 1, timestamp: new Date().toISOString() });
    await monitor.flush();
    expect(monitor.pending).toBe(1);
    expect(onError).toHaveBeenCalledWith(expect.any(ApexNetworkError));

    mode = 'up';
    await monitor.flush();
    expect(batches).toEqual([[expect.objectContaining({ endpoint: '/a' })]]);

    mode = 'invalid';
    monitor.record({ method: 'GET', endpoint: '/bad', statusCode: 200, latencyMs: 1, timestamp: new Date().toISOString() });
    await monitor.flush();
    expect(monitor.pending).toBe(0);
    await monitor.close();
  });

  it('a retried batch keeps its idempotency key, so a batch that did arrive is not stored twice', async () => {
    const keys: string[] = [];
    let fail = true;
    const batch = vi.fn(async (_body: unknown, options?: { idempotencyKey?: string }) => {
      keys.push(options!.idempotencyKey!);
      if (fail) throw new ApexNetworkError('response lost');
      return {};
    });
    const monitor = createRequestMonitor({ ingest: { batch } }, { flushIntervalMs: 60_000, onError: () => undefined });
    const entry = (e: string): RequestRecord => ({
      method: 'GET',
      endpoint: e,
      statusCode: 200,
      latencyMs: 1,
      timestamp: new Date().toISOString(),
    });
    monitor.record(entry('/a'));
    await monitor.flush();
    monitor.record(entry('/b')); // arrives meanwhile: not part of the retried batch
    fail = false;
    await monitor.flush();
    expect(batch.mock.calls.map((c) => (c[0] as { logs: RequestRecord[] }).logs.map((l) => l.endpoint))).toEqual([['/a'], ['/a'], ['/b']]);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
    await monitor.close();
  });

  it('caps the unsent queue, dropping the oldest, and never throws into the app', async () => {
    const { client } = fakeClient(async () => {
      throw new ApexNetworkError('down');
    });
    const monitor = createRequestMonitor(client, { flushIntervalMs: 60_000, batchSize: 5, maxQueue: 10, onError: () => undefined });
    for (let i = 0; i < 25; i++)
      monitor.record({ method: 'GET', endpoint: `/${i}`, statusCode: 200, latencyMs: 1, timestamp: new Date().toISOString() });
    await monitor.flush();
    expect(monitor.pending).toBe(10);
    await expect(monitor.close()).resolves.toBeUndefined();
  });

  it('close() sends what is left and ignores later requests', async () => {
    const { client, batches } = fakeClient();
    const monitor = createRequestMonitor(client, { flushIntervalMs: 60_000 });
    monitor.record({ method: 'GET', endpoint: '/last', statusCode: 200, latencyMs: 1, timestamp: new Date().toISOString() });
    await monitor.close();
    monitor.record({ method: 'GET', endpoint: '/after', statusCode: 200, latencyMs: 1, timestamp: new Date().toISOString() });
    expect(batches).toEqual([[expect.objectContaining({ endpoint: '/last' })]]);
    expect(monitor.pending).toBe(0);
  });
});
