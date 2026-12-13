#!/usr/bin/env node
/**
 * Fills a local ApexMonitor with realistic demo data, so every dashboard page has something
 * to show: a demo account and project, ingest + RUM keys, a day of API traffic (with errors,
 * slow endpoints and a recent latency spike), browser page views and web vitals, alert rules
 * and a second team member.
 *
 *   npm run dev:seed                       # against http://localhost:3000
 *   API_URL=http://localhost:3100 npm run dev:seed
 *
 * Sign in with the demo account below (local development only). Re-running adds more traffic;
 * the latency spike only becomes an insight again once the previous one has left the detector's
 * 30-minute baseline (spikes repeated within that window look normal).
 */

const API_URL = process.env.API_URL ?? 'http://localhost:3000';
const DEMO = {
  email: process.env.DEMO_EMAIL ?? 'demo@example.com',
  password: process.env.DEMO_PASSWORD ?? 'demo-password-123',
  name: 'Demo Owner',
};
const TEAMMATE = { email: 'teammate@example.com', password: 'demo-password-123', name: 'Riya Developer' };

async function call(method, path, { token, apiKey, rumKey, body, headers = {} } = {}) {
  const res = await fetch(`${API_URL}/api/v1${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(apiKey ? { 'x-api-key': apiKey } : {}),
      ...(rumKey ? { 'x-rum-key': rumKey } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  const json = text ? JSON.parse(text) : null;
  return { status: res.status, data: json?.data ?? json };
}

async function signIn(user) {
  const reg = await call('POST', '/auth/register', { body: user });
  if (reg.status === 201) return reg.data.accessToken;
  const login = await call('POST', '/auth/login', { body: { email: user.email, password: user.password } });
  if (login.status !== 200) throw new Error(`Could not sign in ${user.email}: HTTP ${login.status} ${JSON.stringify(login.data)}`);
  return login.data.accessToken;
}

const ENDPOINTS = [
  { method: 'GET', path: () => `/api/products/${rand(1, 500)}`, p50: 45, errorRate: 0.01, weight: 30 },
  { method: 'GET', path: () => '/api/products', p50: 80, errorRate: 0.005, weight: 20 },
  { method: 'GET', path: () => '/api/search', p50: 140, errorRate: 0.02, weight: 15 },
  { method: 'POST', path: () => '/api/cart/items', p50: 60, errorRate: 0.02, weight: 10 },
  { method: 'POST', path: () => '/api/checkout', p50: 420, errorRate: 0.12, weight: 6 },
  { method: 'POST', path: () => '/api/auth/login', p50: 95, errorRate: 0.08, weight: 6, clientErrors: [401, 429] },
  { method: 'GET', path: () => `/api/orders/${crypto.randomUUID()}`, p50: 70, errorRate: 0.03, weight: 8, clientErrors: [404] },
  { method: 'DELETE', path: () => `/api/cart/items/${rand(1, 90)}`, p50: 35, errorRate: 0.01, weight: 3 },
  { method: 'GET', path: () => '/health', p50: 3, errorRate: 0, weight: 2 },
];
const UAS = [
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0',
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36',
];
const rand = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;
const pickWeighted = (items) => {
  const total = items.reduce((s, i) => s + i.weight, 0);
  let r = Math.random() * total;
  for (const item of items) if ((r -= item.weight) <= 0) return item;
  return items[0];
};
/** Log-normal-ish latency around p50, with a long tail. */
const latency = (p50) => Math.max(1, Math.round(p50 * Math.exp((Math.random() + Math.random() + Math.random() - 1.5) * 0.9)));

function request(at, overrides = {}) {
  const e = pickWeighted(ENDPOINTS);
  const failed = Math.random() < e.errorRate;
  const status = failed
    ? e.clientErrors && Math.random() < 0.6
      ? e.clientErrors[rand(0, e.clientErrors.length - 1)]
      : 500
    : e.method === 'POST'
      ? 201
      : 200;
  return {
    method: e.method,
    endpoint: e.path(),
    statusCode: status,
    latencyMs: latency(e.p50) * (status >= 500 ? 3 : 1),
    ip: `203.0.113.${rand(1, 254)}`,
    userAgent: UAS[rand(0, UAS.length - 1)],
    timestamp: new Date(at).toISOString(),
    tags: Math.random() < 0.3 ? ['plan:pro'] : [],
    ...overrides,
  };
}

async function sendLogs(apiKey, logs) {
  for (let i = 0; i < logs.length; i += 500) {
    const res = await call('POST', '/ingest', {
      apiKey,
      body: { sdkVersion: Math.random() < 0.7 ? '1.4.0' : '1.3.2', logs: logs.slice(i, i + 500) },
    });
    if (res.status !== 202) throw new Error(`Ingest failed: HTTP ${res.status} ${JSON.stringify(res.data)}`);
  }
}

/** Re-running the seed creates new keys (a key is only readable when created): drop the old demo ones. */
async function revokeOlderDemoKeys(token, projectId, keepIngestId, keepRumId) {
  if (!keepIngestId || !keepRumId) return; // never revoke without knowing which key to keep
  const ingest = await call('GET', '/keys', { token });
  for (const key of ingest.data?.keys ?? []) {
    if (key.projectId === projectId && key.id !== keepIngestId && key.label?.startsWith('Demo backend')) {
      await call('DELETE', `/keys/${key.id}?projectId=${projectId}`, { token });
    }
  }
  const rum = await call('GET', `/keys/rum?projectId=${projectId}`, { token });
  for (const key of rum.data?.keys ?? []) {
    if (key.id !== keepRumId && key.label === 'Demo website') {
      await call('DELETE', `/keys/rum/${key.id}?projectId=${projectId}`, { token });
    }
  }
}

async function confirmDemoEmails(emails) {
  const uri = process.env.PG_URI ?? 'postgresql://pulse:pulse_dev_password@localhost:9999/apexmonitor';
  const { default: pg } = await import('pg');
  const db = new pg.Client({ connectionString: uri });
  try {
    await db.connect();
    await db.query('UPDATE users SET email_verified_at = COALESCE(email_verified_at, NOW()) WHERE email = ANY($1)', [emails]);
  } catch (error) {
    console.log(`(demo emails not confirmed: ${error.message}; set PG_URI)`);
  } finally {
    await db.end().catch(() => undefined);
  }
}

async function main() {
  console.log(`Seeding ${API_URL} …`);
  const health = await fetch(`${API_URL}/health`).catch(() => null);
  if (!health?.ok) throw new Error(`API not reachable at ${API_URL}. Start it with npm run dev:server.`);

  const token = await signIn(DEMO);
  await signIn(TEAMMATE); // registers the teammate so they can be added below
  const projects = await call('GET', '/projects', { token });
  const project = projects.data.projects[0];
  console.log(`Project: ${project.name} (${project.id})`);

  const ingest = await call('POST', '/keys', {
    token,
    body: { projectId: project.id, label: `Demo backend ${new Date().toISOString().slice(0, 10)}` },
  });
  const rum = await call('POST', '/keys/rum', { token, body: { projectId: project.id, label: 'Demo website', allowedOrigins: [] } });
  if (ingest.status !== 201 || rum.status !== 201) throw new Error('Could not create keys');
  await revokeOlderDemoKeys(token, project.id, ingest.data.keyId, rum.data.keyId);

  // A day of traffic, busier in the daytime, plus a dense last 30 minutes for live views.
  const now = Date.now();
  const logs = [];
  for (let h = 24; h >= 1; h--) {
    const hourOfDay = new Date(now - h * 3600_000).getUTCHours();
    const perHour = Math.round(60 + 80 * Math.max(0, Math.sin(((hourOfDay - 3) / 24) * Math.PI * 2)));
    for (let i = 0; i < perHour; i++) logs.push(request(now - h * 3600_000 + Math.random() * 3600_000));
  }
  for (let m = 30; m >= 3; m--) {
    for (let i = 0; i < 6; i++) logs.push(request(now - m * 60_000 + Math.random() * 60_000));
    for (let i = 0; i < 4; i++)
      logs.push(
        request(now - m * 60_000 + Math.random() * 60_000, {
          method: 'GET',
          endpoint: '/api/search',
          statusCode: 200,
          latencyMs: latency(140),
        }),
      );
  }
  logs.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  await sendLogs(ingest.data.plaintextKey, logs);

  // Then a latency spike on search in the current minute, sent once the baseline is in, so the
  // anomaly detector (p99 vs the previous 30 minutes) records an insight.
  await new Promise((resolve) => setTimeout(resolve, 3000));
  const spikeAt = Date.now();
  const spike = Array.from({ length: 10 }, (_, i) =>
    request(spikeAt - i * 1000, { method: 'GET', endpoint: '/api/search', statusCode: 200, latencyMs: rand(1800, 2600) }),
  );
  await sendLogs(ingest.data.plaintextKey, spike);
  console.log(`Sent ${logs.length + spike.length} requests (including a latency spike on /api/search)`);

  // Browser analytics.
  const pages = ['/', '/pricing', '/products', '/products/42', '/checkout', '/blog/launch'];
  const referrers = ['https://www.google.com/search', 'https://news.ycombinator.com/', 'https://t.co/x', ''];
  const countries = ['IN', 'US', 'DE', 'GB', 'SG', 'BR'];
  let rumCount = 0;
  // Visitors are counted by hashed IP + browser (no cookies), so each batch is one visitor's device.
  for (let batch = 0; batch < 48; batch++) {
    const country = countries[batch % countries.length];
    const events = Array.from({ length: 10 }, () => {
      const at = now - Math.random() * 24 * 3600_000;
      const vital = Math.random() < 0.4;
      return {
        type: vital ? 'web_vital' : 'page_view',
        path: pages[rand(0, pages.length - 1)],
        referrer: referrers[rand(0, referrers.length - 1)],
        timestamp: new Date(at).toISOString(),
        sessionId: `s${batch}-${rand(1, 3)}`,
        visitorId: `v${batch}`,
        ttfbMs: rand(60, 900),
        fcpMs: rand(300, 2600),
        lcpMs: rand(700, 4800),
      };
    });
    const res = await call('POST', '/rum', {
      rumKey: rum.data.key,
      body: { events },
      headers: {
        'user-agent': UAS[batch % UAS.length],
        'cf-ipcountry': country,
        'x-forwarded-for': `198.51.100.${batch + 1}`,
        origin: 'https://shop.example',
      },
    });
    if (res.status !== 202) throw new Error(`RUM ingest failed: HTTP ${res.status} ${JSON.stringify(res.data)}`);
    rumCount += events.length;
  }
  console.log(`Sent ${rumCount} browser events`);

  // Alert rules: one that fires (checkout errors), one that stays quiet.
  const rules = await call('GET', `/alerts/rules?projectId=${project.id}`, { token });
  if ((rules.data.rules ?? []).length === 0) {
    await call('POST', '/alerts/rules', {
      token,
      body: {
        projectId: project.id,
        name: 'Checkout errors',
        conditionType: 'error_rate_high',
        threshold: 5,
        windowMinutes: 60,
        endpointFilter: '/api/checkout',
      },
    });
    await call('POST', '/alerts/rules', {
      token,
      body: {
        projectId: project.id,
        name: 'Slow search',
        conditionType: 'latency_p99_high',
        threshold: 3000,
        windowMinutes: 15,
        endpointFilter: '/api/search',
      },
    });
  }

  // A teammate with read-only access. Adding members needs a confirmed owner: confirm both demo
  // accounts directly (local development only; a real user opens the emailed link).
  await confirmDemoEmails([DEMO.email, TEAMMATE.email]);
  const added = await call('POST', `/projects/${project.id}/members`, { token, body: { email: TEAMMATE.email, role: 'developer' } });
  if (![201, 409].includes(added.status) && added.status >= 400) console.log(`(teammate not added: HTTP ${added.status})`);

  console.log(`\nDone. Sign in at the dashboard as ${DEMO.email} (password: see DEMO_PASSWORD in scripts/dev-seed.mjs).`);
  console.log('Aggregates appear within a few seconds; alerts are evaluated once a minute.');
}

main().catch((error) => {
  console.error(`dev-seed failed: ${error.message}`);
  process.exit(1);
});
