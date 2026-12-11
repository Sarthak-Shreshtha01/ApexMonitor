#!/usr/bin/env node
/**
 * A small "shop" API instrumented with @apexmonitor/sdk, plus a load driver, so ApexMonitor can be
 * watched with real traffic going through the whole pipeline (HTTP app → SDK → ingest → queue →
 * workers → dashboard), not inserted demo rows.
 *
 *   APEX_API_KEY=pk_test_… npm run demo:app
 *
 * Environment:
 *   APEX_API_KEY       ingest key of the project to send to (required; create one on the Keys page)
 *   API_URL            ApexMonitor API (default http://localhost:3000)
 *   RPS                requests per second the driver sends to the shop (default 12)
 *   DURATION_S         stop after this many seconds (default 600; 0 = until Ctrl+C)
 *   INCIDENT_AFTER_S   start an incident after this many seconds: checkout fails and search is
 *                      slow for INCIDENT_FOR_S seconds (default 90; 0 = never)
 *   INCIDENT_FOR_S     length of the incident (default 60)
 *
 * Local development only: it runs the shop on a random localhost port.
 */
import http from 'node:http';
import express from 'express';
import { ApexClient } from '../packages/sdk/dist/index.js';

const API_URL = process.env.API_URL ?? 'http://localhost:3000';
const KEY = process.env.APEX_API_KEY;
const RPS = Number(process.env.RPS ?? 12);
const DURATION_S = Number(process.env.DURATION_S ?? 600);
const INCIDENT_AFTER_S = Number(process.env.INCIDENT_AFTER_S ?? 90);
const INCIDENT_FOR_S = Number(process.env.INCIDENT_FOR_S ?? 60);

if (!KEY) {
  console.error('Set APEX_API_KEY to an ingest key (Keys page). Example: APEX_API_KEY=pk_test_… npm run demo:app');
  process.exit(1);
}

const startedAt = Date.now();
const elapsed = () => (Date.now() - startedAt) / 1000;
const inIncident = () => INCIDENT_AFTER_S > 0 && elapsed() >= INCIDENT_AFTER_S && elapsed() < INCIDENT_AFTER_S + INCIDENT_FOR_S;

// ---- the instrumentation: what a user adds to their own app ---------------------------------
const apex = new ApexClient({ baseUrl: API_URL, auth: { type: 'apiKey', key: KEY } });
let buffer = [];
const stats = { sent: 0, failedBatches: 0 };

function apexMiddleware(req, res, next) {
  const start = process.hrtime.bigint();
  res.on('finish', () => {
    buffer.push({
      method: req.method,
      endpoint: req.originalUrl.split('?')[0],
      statusCode: res.statusCode,
      latencyMs: Number(process.hrtime.bigint() - start) / 1e6,
      timestamp: new Date().toISOString(),
      ip: req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '127.0.0.1',
      userAgent: req.headers['user-agent'] ?? 'unknown',
    });
  });
  next();
}

async function flush() {
  if (buffer.length === 0) return;
  const logs = buffer.splice(0, 500);
  try {
    await apex.ingest.batch({ logs });
    stats.sent += logs.length;
  } catch (error) {
    stats.failedBatches += 1;
    buffer.unshift(...logs); // keep them for the next try
    console.warn(`ingest failed (${error.code ?? error.status ?? error.message}); retrying with the next flush`);
  }
}
const flushTimer = setInterval(flush, 1000);

// ---- the shop ------------------------------------------------------------------------------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const jitter = (base, spread) => base + Math.random() * spread;

const app = express();
app.use(apexMiddleware);
app.use(express.json());

app.get('/api/products', async (_req, res) => {
  await sleep(jitter(20, 40));
  res.json([{ id: 1 }, { id: 2 }]);
});
app.get('/api/products/:id', async (req, res) => {
  await sleep(jitter(15, 30));
  if (Math.random() < 0.03) return res.status(404).json({ error: 'not found' });
  res.json({ id: req.params.id });
});
app.get('/api/search', async (_req, res) => {
  await sleep(inIncident() ? jitter(1800, 1500) : jitter(60, 120));
  res.json([]);
});
app.post('/api/cart/items', async (_req, res) => {
  await sleep(jitter(30, 50));
  res.status(201).json({ ok: true });
});
app.post('/api/checkout', async (_req, res) => {
  await sleep(jitter(150, 200));
  if (inIncident() ? Math.random() < 0.6 : Math.random() < 0.01) return res.status(502).json({ error: 'payment gateway' });
  res.json({ orderId: Math.floor(Math.random() * 1e6) });
});
app.post('/api/auth/login', async (_req, res) => {
  await sleep(jitter(80, 60));
  if (Math.random() < 0.05) return res.status(401).json({ error: 'bad credentials' });
  res.json({ token: 'x' });
});
app.get('/health', (_req, res) => res.json({ ok: true }));

// ---- the driver: a realistic mix of calls ----------------------------------------------------
const MIX = [
  ['GET', '/api/products', 30],
  ['GET', () => `/api/products/${1 + Math.floor(Math.random() * 200)}`, 30],
  ['GET', '/api/search?q=shoes', 15],
  ['POST', '/api/cart/items', 10],
  ['POST', '/api/checkout', 6],
  ['POST', '/api/auth/login', 6],
  ['GET', '/health', 3],
];
const totalWeight = MIX.reduce((s, [, , w]) => s + w, 0);
function pick() {
  let r = Math.random() * totalWeight;
  for (const [method, path, w] of MIX) {
    r -= w;
    if (r <= 0) return [method, typeof path === 'function' ? path() : path];
  }
  return ['GET', '/health'];
}

const server = http.createServer(app).listen(0, '127.0.0.1', () => {
  const { port } = server.address();
  console.log(`demo shop on http://127.0.0.1:${port}, sending ${RPS} req/s to it; telemetry → ${API_URL}`);
  if (INCIDENT_AFTER_S > 0) console.log(`incident (checkout 502s, slow search) from ${INCIDENT_AFTER_S}s for ${INCIDENT_FOR_S}s`);

  const driver = setInterval(() => {
    // Poisson-ish: vary the per-tick count around the target rate
    const n = Math.max(0, Math.round((RPS / 10) * (0.6 + Math.random() * 0.8)));
    for (let i = 0; i < n; i += 1) {
      const [method, path] = pick();
      fetch(`http://127.0.0.1:${port}${path}`, {
        method,
        headers: { 'content-type': 'application/json' },
        body: method === 'POST' ? '{}' : undefined,
      }).catch(() => undefined);
    }
  }, 100);

  const report = setInterval(() => {
    console.log(
      `${Math.round(elapsed())}s  sent ${stats.sent} requests${inIncident() ? '  [INCIDENT]' : ''}${stats.failedBatches ? `  (${stats.failedBatches} failed batches)` : ''}`,
    );
  }, 10_000);

  const stop = async () => {
    clearInterval(driver);
    clearInterval(report);
    await sleep(500);
    clearInterval(flushTimer);
    await flush();
    server.close();
    console.log(`done: ${stats.sent} requests reported`);
    process.exit(0);
  };
  process.on('SIGINT', stop);
  if (DURATION_S > 0) setTimeout(stop, DURATION_S * 1000);
});
