#!/usr/bin/env node
/**
 * Fills a local ApexMonitor with realistic demo data, so every dashboard page has something to
 * show. The demo account owns five projects, each a different kind of service with its own
 * endpoints, callers, countries and incidents:
 *
 *   Acme Shop API        storefront API: checkout errors, a latency spike on search right now
 *   Payments Gateway     card payments: a bank outage (502/503/504) two days ago
 *   Mobile App Backend   app API, the busiest: a slow release on /v2/feed three days ago
 *   Marketing Website    mostly browser analytics, a small contact/newsletter API
 *   Internal Admin       low traffic, staff only, office hours
 *
 * Each gets Production / Staging / CI keys (and, when new, a revoked one), alert rules, SLOs, teammates
 * and a pending invitation. Traffic covers SEED_DAYS (default 14) with a daily and weekly rhythm,
 * so every timeframe up to 7d has a previous period to compare with. Clients come from real ISP
 * address ranges per country (GeoIP resolves them; only a hash is stored) with real user agents.
 *
 *   npm run dev:seed                                   # against http://localhost:3000
 *   API_URL=http://localhost:3100 SEED_DAYS=3 SEED_VOLUME=0.3 npm run dev:seed
 *
 * Sign in with the demo account below (local development only). Re-running adds more traffic and
 * replaces the seed's keys; the latency spike only becomes an insight again once the previous one
 * has left the detector's 30-minute baseline.
 */

const API_URL = process.env.API_URL ?? 'http://localhost:3000';
const SEED_DAYS = Math.max(1, Number(process.env.SEED_DAYS ?? 14));
/** Multiplies every project's traffic (0.2 for a quick seed, 3 for a heavy one). */
const VOLUME = Math.max(0.05, Number(process.env.SEED_VOLUME ?? 1));
const DEMO = {
  email: process.env.DEMO_EMAIL ?? 'demo@example.com',
  password: process.env.DEMO_PASSWORD ?? 'demo-password-123',
  name: 'Demo Owner',
};
const TEAMMATE = { email: 'teammate@example.com', password: 'demo-password-123', name: 'Riya Developer' };
const SRE = { email: 'sre@example.com', password: 'demo-password-123', name: 'Arjun SRE' };

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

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
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text.slice(0, 200) };
  }
  return { status: res.status, data: json?.data ?? json };
}

async function signIn(user) {
  const reg = await call('POST', '/auth/register', { body: user });
  if (reg.status === 201) return reg.data.accessToken;
  const login = await call('POST', '/auth/login', { body: { email: user.email, password: user.password } });
  if (login.status !== 200) throw new Error(`Could not sign in ${user.email}: HTTP ${login.status} ${JSON.stringify(login.data)}`);
  return login.data.accessToken;
}

// Randomness
const rand = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;
const pick = (list) => list[Math.floor(Math.random() * list.length)];
const pickWeighted = (items) => {
  const total = items.reduce((s, i) => s + i.weight, 0);
  let r = Math.random() * total;
  for (const item of items) if ((r -= item.weight) <= 0) return item;
  return items[0];
};
const pickKey = (weights) => pickWeighted(Object.entries(weights).map(([key, weight]) => ({ key, weight }))).key;
/** Log-normal-ish latency around p50, with a long tail. */
const latency = (p50) => Math.max(1, Math.round(p50 * Math.exp((Math.random() + Math.random() + Math.random() - 1.5) * 0.9)));

// Real-world clients
/** Consumer ISP ranges that the DB-IP country database places in these countries. */
const IP_RANGES = {
  IN: ['49.36', '106.51', '117.200'],
  US: ['73.15', '24.5'],
  GB: ['86.140', '81.2'],
  DE: ['84.130', '91.5'],
  SG: ['116.86', '121.6'],
  BR: ['177.10'],
  JP: ['126.20'],
  AU: ['1.120', '101.170'],
  FR: ['90.20'],
  CA: ['70.50', '142.120'],
  NG: ['41.190', '197.210'],
};
/** A stable pool of client addresses per country, so the same clients come back. */
const CLIENTS = Object.fromEntries(
  Object.entries(IP_RANGES).map(([cc, prefixes]) => [
    cc,
    Array.from({ length: 40 }, () => `${pick(prefixes)}.${rand(0, 255)}.${rand(1, 254)}`),
  ]),
);
const UA = {
  chromeMac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  safariIphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  firefoxWin: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0',
  chromeAndroid: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  edgeWin: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
  samsung:
    'Mozilla/5.0 (Linux; Android 14; SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36',
  iosApp: 'AcmeApp/5.12.1 (iPhone15,2; iOS 18.1; Scale/3.00)',
  androidApp: 'okhttp/4.12.0',
  flutter: 'Dart/3.5 (dart:io)',
  python: 'python-requests/2.32.3',
  go: 'Go-http-client/2.0',
  node: 'node',
  curl: 'curl/8.7.1',
  webhook: 'Webhook-Dispatcher/1.0',
};

// The five services
const okStatus = (method) => (method === 'POST' ? 201 : method === 'DELETE' ? 204 : 200);
const SERVICES = [
  {
    name: 'Acme Shop API',
    perHour: 260,
    sdk: ['1.4.0', '1.3.2'],
    countries: { IN: 40, US: 20, GB: 8, DE: 7, SG: 6, AU: 5, CA: 5, BR: 5, NG: 4 },
    agents: { chromeMac: 20, safariIphone: 20, chromeAndroid: 20, firefoxWin: 8, edgeWin: 8, samsung: 6, node: 18 },
    endpoints: [
      { method: 'GET', path: () => `/api/products/${rand(1, 500)}`, p50: 45, errorRate: 0.01, errors: [404, 500], weight: 30 },
      { method: 'GET', path: () => '/api/products', p50: 80, errorRate: 0.005, weight: 20 },
      { method: 'GET', path: () => '/api/search', p50: 140, errorRate: 0.02, errors: [400, 500], weight: 15 },
      { method: 'POST', path: () => '/api/cart/items', p50: 60, errorRate: 0.02, errors: [409, 422, 500], weight: 10 },
      { method: 'POST', path: () => '/api/checkout', p50: 420, errorRate: 0.1, errors: [402, 422, 500, 502], weight: 6 },
      { method: 'POST', path: () => '/api/auth/login', p50: 95, errorRate: 0.08, errors: [401, 401, 429], weight: 6 },
      { method: 'GET', path: () => `/api/orders/${crypto.randomUUID()}`, p50: 70, errorRate: 0.03, errors: [404, 403], weight: 8 },
      { method: 'DELETE', path: () => `/api/cart/items/${rand(1, 90)}`, p50: 35, errorRate: 0.01, weight: 3 },
      { method: 'GET', path: () => '/health', p50: 3, errorRate: 0, weight: 2 },
    ],
    incidents: [],
    slos: [
      { name: 'Storefront availability', kind: 'availability', target: 99, windowDays: 30 },
      { name: 'Checkout succeeds', kind: 'availability', method: 'POST', endpoint: '/api/checkout', target: 99.5, windowDays: 30 },
      { name: 'Search under 500ms', kind: 'latency', method: 'GET', endpoint: '/api/search', target: 95, thresholdMs: 500, windowDays: 7 },
    ],
    rum: { perDay: 900, origin: 'https://shop.acme.example', pages: ['/', '/products', '/products/42', '/cart', '/checkout', '/account'] },
    alerts: [
      { name: 'Checkout errors', conditionType: 'error_rate_high', threshold: 5, windowMinutes: 60, endpointFilter: '/api/checkout' },
      { name: 'Slow search', conditionType: 'latency_p99_high', threshold: 3000, windowMinutes: 15, endpointFilter: '/api/search' },
      // Multi-window burn-rate alert on an objective (sloName is resolved to its id below).
      { name: 'Checkout budget burning', conditionType: 'slo_burn_rate', threshold: 14.4, windowMinutes: 60, sloName: 'Checkout succeeds' },
      // Remediation in dry run: each firing is recorded, nothing is called.
      {
        name: 'Storefront down: roll back',
        conditionType: 'error_rate_high',
        threshold: 25,
        windowMinutes: 5,
        remediationUrl: 'https://deploy.acme.example/hooks/rollback',
        remediationDryRun: true,
        remediationCooldownMinutes: 60,
      },
    ],
  },
  {
    name: 'Payments Gateway',
    perHour: 140,
    sdk: ['1.4.0'],
    countries: { IN: 55, SG: 15, US: 10, GB: 10, DE: 10 },
    agents: { python: 35, go: 30, node: 20, webhook: 15 },
    endpoints: [
      { method: 'POST', path: () => '/v1/payments', p50: 320, errorRate: 0.04, errors: [400, 402, 402, 422, 500], weight: 30 },
      { method: 'GET', path: () => `/v1/payments/${rand(100000, 999999)}`, p50: 40, errorRate: 0.01, errors: [404], weight: 25 },
      {
        method: 'POST',
        path: () => `/v1/payments/${rand(100000, 999999)}/capture`,
        p50: 380,
        errorRate: 0.03,
        errors: [409, 500],
        weight: 12,
      },
      { method: 'POST', path: () => '/v1/refunds', p50: 260, errorRate: 0.02, errors: [400, 409], weight: 6 },
      { method: 'POST', path: () => '/v1/webhooks/bank', p50: 25, errorRate: 0.05, errors: [400, 401], weight: 15 },
      { method: 'GET', path: () => '/v1/settlements', p50: 900, errorRate: 0.01, weight: 4 },
      { method: 'POST', path: () => '/v1/customers', p50: 110, errorRate: 0.02, errors: [409, 422], weight: 6 },
      { method: 'GET', path: () => '/healthz', p50: 2, errorRate: 0, weight: 2 },
    ],
    // The acquiring bank timed out for 45 minutes two days ago.
    incidents: [
      {
        start: Date.now() - 2 * DAY - 5 * HOUR,
        minutes: 45,
        match: (log) => log.endpoint.startsWith('/v1/payments'),
        apply: (log) => ({
          ...log,
          statusCode: Math.random() < 0.55 ? pick([502, 503, 504]) : log.statusCode,
          latencyMs: rand(4000, 30000),
        }),
      },
    ],
    slos: [
      { name: 'Payments API availability', kind: 'availability', method: 'POST', endpoint: '/v1/payments', target: 99.9, windowDays: 30 },
      {
        name: 'Payments under 1s',
        kind: 'latency',
        method: 'POST',
        endpoint: '/v1/payments',
        target: 99,
        thresholdMs: 1000,
        windowDays: 7,
      },
    ],
    alerts: [
      { name: 'Payment failures', conditionType: 'error_rate_high', threshold: 8, windowMinutes: 15, endpointFilter: '/v1/payments' },
      { name: 'Slow API', conditionType: 'latency_p99_high', threshold: 2500, windowMinutes: 30 },
    ],
  },
  {
    name: 'Mobile App Backend',
    perHour: 420,
    sdk: ['1.4.0', '1.3.2', '1.2.0'],
    countries: { IN: 45, US: 15, BR: 10, NG: 8, JP: 6, GB: 6, FR: 5, AU: 5 },
    agents: { iosApp: 40, androidApp: 45, flutter: 15 },
    endpoints: [
      { method: 'GET', path: () => '/v2/feed', p50: 180, errorRate: 0.01, errors: [500, 503], weight: 30 },
      { method: 'GET', path: () => `/v2/users/${rand(1000, 99999)}/profile`, p50: 60, errorRate: 0.01, errors: [404], weight: 15 },
      { method: 'POST', path: () => '/v2/sessions', p50: 120, errorRate: 0.05, errors: [401, 401, 429], weight: 8 },
      { method: 'GET', path: () => '/v2/notifications', p50: 75, errorRate: 0.005, weight: 15 },
      { method: 'POST', path: () => '/v2/media/upload', p50: 1400, errorRate: 0.04, errors: [413, 415, 500, 504], weight: 5 },
      { method: 'POST', path: () => '/v2/events', p50: 15, errorRate: 0.002, weight: 20 },
      { method: 'PATCH', path: () => `/v2/users/${rand(1000, 99999)}/settings`, p50: 90, errorRate: 0.02, errors: [400, 422], weight: 4 },
      { method: 'GET', path: () => '/v2/config', p50: 8, errorRate: 0, weight: 3 },
    ],
    // Release 5.12.0 made the feed slow for six hours until it was rolled back.
    incidents: [
      {
        start: Date.now() - 3 * DAY - 9 * HOUR,
        minutes: 360,
        match: (log) => log.endpoint === '/v2/feed',
        apply: (log) => ({ ...log, latencyMs: log.latencyMs * rand(4, 9), statusCode: Math.random() < 0.06 ? 504 : log.statusCode }),
      },
    ],
    slos: [
      { name: 'Feed under 1s', kind: 'latency', method: 'GET', endpoint: '/v2/feed', target: 99, thresholdMs: 1000, windowDays: 7 },
      { name: 'App API availability', kind: 'availability', target: 99.5, windowDays: 30 },
    ],
    alerts: [{ name: 'Feed latency', conditionType: 'latency_p99_high', threshold: 2000, windowMinutes: 15, endpointFilter: '/v2/feed' }],
  },
  {
    name: 'Marketing Website',
    perHour: 30,
    sdk: ['1.4.0'],
    countries: { US: 30, IN: 25, GB: 15, DE: 10, CA: 10, AU: 10 },
    agents: { chromeMac: 30, safariIphone: 25, chromeAndroid: 20, firefoxWin: 10, edgeWin: 15 },
    endpoints: [
      { method: 'POST', path: () => '/api/newsletter', p50: 140, errorRate: 0.06, errors: [400, 409, 422], weight: 40 },
      { method: 'POST', path: () => '/api/contact', p50: 380, errorRate: 0.03, errors: [400, 429, 500], weight: 20 },
      { method: 'GET', path: () => '/api/pricing', p50: 25, errorRate: 0, weight: 30 },
      { method: 'GET', path: () => '/api/og-image', p50: 650, errorRate: 0.02, errors: [500], weight: 10 },
    ],
    incidents: [],
    rum: {
      perDay: 2400,
      origin: 'https://www.acme.example',
      pages: ['/', '/pricing', '/features', '/blog', '/blog/launch-week', '/blog/observability-101', '/docs', '/about', '/contact'],
    },
    alerts: [],
  },
  {
    name: 'Internal Admin',
    perHour: 14,
    sdk: ['1.3.2'],
    countries: { IN: 80, SG: 20 },
    agents: { chromeMac: 60, edgeWin: 30, curl: 10 },
    endpoints: [
      { method: 'GET', path: () => '/admin/orders', p50: 240, errorRate: 0.01, errors: [500], weight: 35 },
      { method: 'GET', path: () => `/admin/users/${rand(1000, 99999)}`, p50: 90, errorRate: 0.04, errors: [403, 404], weight: 25 },
      { method: 'POST', path: () => '/admin/refunds', p50: 300, errorRate: 0.05, errors: [403, 422], weight: 10 },
      { method: 'GET', path: () => '/admin/reports/daily', p50: 2600, errorRate: 0.02, errors: [504], weight: 10 },
      {
        method: 'PUT',
        path: () => `/admin/feature-flags/${pick(['new-checkout', 'dark-mode', 'upi-autopay'])}`,
        p50: 70,
        errorRate: 0.01,
        weight: 5,
      },
      { method: 'DELETE', path: () => `/admin/sessions/${rand(1, 9999)}`, p50: 40, errorRate: 0.02, errors: [404], weight: 5 },
    ],
    incidents: [],
    alerts: [],
    // Staff work office hours (IST), Monday to Friday.
    officeHours: true,
  },
];

/** Requests in one hour: a daily wave peaking in the Indian evening, quieter weekends, some noise. */
function hourlyVolume(service, at) {
  const ist = new Date(at + 5.5 * HOUR);
  const hour = ist.getUTCHours();
  const weekend = [0, 6].includes(ist.getUTCDay());
  if (service.officeHours && (weekend || hour < 9 || hour > 19)) return Math.random() < 0.3 ? 1 : 0;
  const wave = 0.35 + 0.65 * Math.max(0, Math.sin(((hour - 6) / 24) * Math.PI * 2));
  const noise = 0.85 + Math.random() * 0.3;
  return Math.round(service.perHour * VOLUME * wave * (weekend ? 0.7 : 1) * noise);
}

function request(service, at, overrides = {}) {
  const e = pickWeighted(service.endpoints);
  const statusCode = Math.random() < e.errorRate ? pick(e.errors ?? [500]) : okStatus(e.method);
  const country = pickKey(service.countries);
  let log = {
    method: e.method,
    endpoint: e.path(),
    statusCode,
    latencyMs: latency(e.p50) * (statusCode >= 500 ? 3 : 1),
    ip: pick(CLIENTS[country]),
    userAgent: UA[pickKey(service.agents)],
    timestamp: new Date(at).toISOString(),
    tags: Math.random() < 0.3 ? ['plan:pro'] : [],
    ...overrides,
  };
  for (const incident of service.incidents) {
    if (at >= incident.start && at < incident.start + incident.minutes * 60_000 && incident.match(log)) log = incident.apply(log);
  }
  return { ...log, latencyMs: Math.min(log.latencyMs, 300_000) };
}

async function sendLogs(apiKey, logs, sdkVersions = ['1.4.0']) {
  for (let i = 0; i < logs.length; i += 500) {
    for (let attempt = 0; ; attempt++) {
      const res = await call('POST', '/ingest', { apiKey, body: { sdkVersion: pick(sdkVersions), logs: logs.slice(i, i + 500) } });
      if (res.status === 202) break;
      // The ingest limit is per project per minute: wait it out rather than fail the seed.
      if ((res.status === 429 || res.status === 503) && attempt < 30) {
        await new Promise((resolve) => setTimeout(resolve, 5000));
        continue;
      }
      throw new Error(`Ingest failed: HTTP ${res.status} ${JSON.stringify(res.data)}`);
    }
  }
}

const KEY_LABELS = ['Production', 'Staging', 'CI pipeline'];

/** A fresh key per label; the seed's older keys with that label are revoked (a key is only readable when created). */
async function rotateKeys(token, projectId, isNew) {
  const created = {};
  for (const label of KEY_LABELS) {
    const res = await call('POST', '/keys', { token, body: { projectId, label } });
    if (res.status !== 201) throw new Error(`Could not create key ${label}: HTTP ${res.status} ${JSON.stringify(res.data)}`);
    created[label] = res.data;
  }
  const keep = new Set(Object.values(created).map((k) => k.keyId));
  const active = await call('GET', `/keys?projectId=${projectId}`, { token });
  for (const key of active.data?.keys ?? []) {
    const fromSeed = KEY_LABELS.includes(key.label) || key.label?.startsWith('Demo backend');
    if (key.projectId === projectId && fromSeed && !keep.has(key.id))
      await call('DELETE', `/keys/${key.id}?projectId=${projectId}`, { token });
  }
  // A new project also gets one revoked key, so the Keys page and Activity show one.
  if (isNew) {
    const old = await call('POST', '/keys', { token, body: { projectId, label: 'Old laptop (lost)' } });
    if (old.status === 201) await call('DELETE', `/keys/${old.data.keyId}?projectId=${projectId}`, { token });
  }
  return created;
}

async function rotateRumKey(token, projectId, origin) {
  const rum = await call('POST', '/keys/rum', { token, body: { projectId, label: 'Website', allowedOrigins: [origin] } });
  if (rum.status !== 201) throw new Error(`Could not create browser key: HTTP ${rum.status} ${JSON.stringify(rum.data)}`);
  const list = await call('GET', `/keys/rum?projectId=${projectId}`, { token });
  for (const key of list.data?.keys ?? []) {
    if (key.id !== rum.data.keyId && ['Website', 'Demo website'].includes(key.label)) {
      await call('DELETE', `/keys/rum/${key.id}?projectId=${projectId}`, { token });
    }
  }
  return rum.data.key;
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

/** The demo's projects, creating any that are missing. The signup project becomes the shop. */
async function ensureProjects(token) {
  const { projects } = (await call('GET', '/projects', { token })).data;
  const owned = projects.filter((p) => p.role === 'owner');
  const byName = new Map(owned.map((p) => [p.name, { project: p, isNew: false }]));
  if (!byName.has(SERVICES[0].name)) {
    const signup = owned.find((p) => !SERVICES.some((s) => s.name === p.name));
    if (signup) {
      await call('PATCH', `/projects/${signup.id}`, { token, body: { name: SERVICES[0].name } });
      byName.set(SERVICES[0].name, { project: { ...signup, name: SERVICES[0].name }, isNew: false });
    }
  }
  for (const service of SERVICES) {
    if (byName.has(service.name)) continue;
    const res = await call('POST', '/projects', { token, body: { name: service.name } });
    if (res.status !== 201) throw new Error(`Could not create ${service.name}: HTTP ${res.status} ${JSON.stringify(res.data)}`);
    byName.set(service.name, { project: res.data.project, isNew: true });
  }
  return SERVICES.map((service) => ({ service, ...byName.get(service.name) }));
}

async function seedTraffic(service, key) {
  const now = Date.now();
  const logs = [];
  for (let h = SEED_DAYS * 24; h >= 1; h--) {
    const hourStart = now - h * HOUR;
    const n = hourlyVolume(service, hourStart);
    for (let i = 0; i < n; i++) logs.push(request(service, hourStart + Math.random() * HOUR));
  }
  // A dense last half hour, so Live traffic and the 1h views have something to show.
  for (let m = 30; m >= 1; m--) {
    const n = Math.max(1, Math.round(hourlyVolume(service, now) / 30));
    for (let i = 0; i < n; i++) logs.push(request(service, now - m * 60_000 + Math.random() * 60_000));
  }
  logs.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  await sendLogs(key, logs, service.sdk);
  return logs.length;
}

const REFERRERS = {
  'https://www.google.com/': 45,
  '': 25,
  'https://www.linkedin.com/': 8,
  'https://news.ycombinator.com/': 6,
  'https://t.co/': 6,
  'https://www.bing.com/': 5,
  'https://duckduckgo.com/': 5,
};
const BROWSERS = { chromeMac: 25, safariIphone: 25, chromeAndroid: 25, firefoxWin: 8, edgeWin: 10, samsung: 7 };

/** Browser visits over the seeded days: page views plus web vitals, slower on phones and on checkout. */
async function seedRum(service, rumKey) {
  const { perDay, origin, pages } = service.rum;
  const now = Date.now();
  const visits = Math.round((perDay * VOLUME * SEED_DAYS) / 5);
  const jobs = [];
  for (let v = 0; v < visits; v++) {
    const country = pickKey(service.countries);
    const ua = UA[pickKey(BROWSERS)];
    const mobile = /iPhone|Android/.test(ua);
    const visitStart = now - Math.random() * SEED_DAYS * DAY;
    const sessionId = `s${crypto.randomUUID().slice(0, 12)}`;
    const referrer = pickKey(REFERRERS);
    const events = [];
    let path = pick(pages);
    for (let i = 0, views = rand(1, 6); i < views; i++) {
      const at = visitStart + i * rand(10, 120) * 1000;
      if (at > now) break;
      const slow = (mobile ? 1.6 : 1) * (path === '/checkout' ? 1.5 : 1);
      events.push({ type: 'page_view', path, referrer: i === 0 ? referrer : '', timestamp: new Date(at).toISOString(), sessionId });
      events.push({
        type: 'web_vital',
        path,
        timestamp: new Date(at + 2000).toISOString(),
        sessionId,
        ttfbMs: Math.round(latency(180) * slow),
        fcpMs: Math.round(latency(900) * slow),
        lcpMs: Math.round(latency(1700) * slow),
      });
      path = pick(pages);
    }
    if (events.length === 0) continue;
    jobs.push(async () => {
      const headers = { 'user-agent': ua, 'cf-ipcountry': country, 'x-forwarded-for': pick(CLIENTS[country]), origin };
      for (let attempt = 0; attempt < 30; attempt++) {
        const res = await call('POST', '/rum', { rumKey, body: { events }, headers });
        if (res.status === 202) return events.length;
        if (res.status !== 429) throw new Error(`RUM ingest failed: HTTP ${res.status} ${JSON.stringify(res.data)}`);
        await new Promise((resolve) => setTimeout(resolve, 5000));
      }
      return 0;
    });
  }
  let sent = 0;
  // A few visitors at a time, like real browsers.
  for (let i = 0; i < jobs.length; i += 16)
    sent += (await Promise.all(jobs.slice(i, i + 16).map((job) => job()))).reduce((a, b) => a + b, 0);
  return sent;
}

async function ensureSlos(token, projectId, slos = []) {
  const existing = await call('GET', `/slos?projectId=${projectId}`, { token });
  const names = new Set((existing.data?.slos ?? []).map((s) => s.name));
  for (const slo of slos) {
    if (names.has(slo.name)) continue;
    const res = await call('POST', '/slos', { token, body: { projectId, ...slo } });
    if (res.status >= 400) console.log(`  (objective "${slo.name}" not created: HTTP ${res.status} ${JSON.stringify(res.data)})`);
  }
}

async function ensureAlerts(token, projectId, alerts) {
  const existing = await call('GET', `/alerts/rules?projectId=${projectId}`, { token });
  const names = new Set((existing.data?.rules ?? []).map((r) => r.name));
  const slos = (await call('GET', `/slos?projectId=${projectId}`, { token })).data?.slos ?? [];
  for (const { sloName, ...rule } of alerts) {
    if (names.has(rule.name)) continue;
    if (sloName) {
      const slo = slos.find((s) => s.name === sloName);
      if (!slo) {
        console.log(`  (alert "${rule.name}" skipped: no objective "${sloName}")`);
        continue;
      }
      rule.sloId = slo.id;
    }
    const res = await call('POST', '/alerts/rules', { token, body: { projectId, ...rule } });
    if (res.status >= 400) console.log(`  (alert "${rule.name}" not created: HTTP ${res.status} ${JSON.stringify(res.data)})`);
  }
}

/** Riya develops on every project; Arjun co-owns payments and mobile (on call) and helps on the shop. */
async function ensureTeam(token, projectId, service) {
  const add = async (email, role) => {
    const res = await call('POST', `/projects/${projectId}/members`, { token, body: { email, role } });
    if (res.status >= 400 && res.status !== 409) console.log(`  (${email} not added to ${service.name}: HTTP ${res.status})`);
  };
  await add(TEAMMATE.email, 'developer');
  if (['Payments Gateway', 'Mobile App Backend'].includes(service.name)) await add(SRE.email, 'owner');
  if (service.name === 'Acme Shop API') {
    await add(SRE.email, 'developer');
    const invites = await call('GET', `/projects/${projectId}/invitations`, { token });
    if (!(invites.data?.invitations ?? []).some((i) => i.email === 'contractor@example.com')) {
      await call('POST', `/projects/${projectId}/invitations`, { token, body: { email: 'contractor@example.com', role: 'developer' } });
    }
  }
}

async function main() {
  console.log(`Seeding ${API_URL} with ${SEED_DAYS} days of traffic (volume ×${VOLUME}) …`);
  const health = await fetch(`${API_URL}/health`).catch(() => null);
  if (!health?.ok) throw new Error(`API not reachable at ${API_URL}. Start it with npm run dev:server.`);
  const started = Date.now();

  const token = await signIn(DEMO);
  await signIn(TEAMMATE);
  await signIn(SRE);
  // Adding members needs a confirmed owner: confirm the demo accounts directly (local development
  // only; a real user opens the emailed link).
  await confirmDemoEmails([DEMO.email, TEAMMATE.email, SRE.email]);

  const projects = await ensureProjects(token);
  const totals = await Promise.all(
    projects.map(async ({ service, project, isNew }) => {
      const keys = await rotateKeys(token, project.id, isNew);
      // Most traffic is production; a sliver comes from staging and CI.
      const production = await seedTraffic(service, keys.Production.plaintextKey);
      const staging = Array.from({ length: Math.round(60 * VOLUME) }, () =>
        request(service, Date.now() - Math.random() * DAY, { tags: ['env:staging'] }),
      );
      const ci = Array.from({ length: Math.round(20 * VOLUME) }, () =>
        request(service, Date.now() - Math.random() * 3 * DAY, { userAgent: UA.curl, tags: ['env:ci'] }),
      );
      await sendLogs(keys.Staging.plaintextKey, staging, service.sdk);
      await sendLogs(keys['CI pipeline'].plaintextKey, ci, service.sdk);
      const rum = service.rum ? await seedRum(service, await rotateRumKey(token, project.id, service.rum.origin)) : 0;
      await ensureSlos(token, project.id, service.slos);
      await ensureAlerts(token, project.id, service.alerts);
      await ensureTeam(token, project.id, service);
      const requests = production + staging.length + ci.length;
      console.log(`  ${service.name}: ${requests.toLocaleString()} requests${rum ? `, ${rum.toLocaleString()} browser events` : ''}`);
      return { requests, rum };
    }),
  );

  // Then a latency spike on the shop's search in the current minute, once the baseline is in, so
  // the anomaly detector (p99 vs the previous 30 minutes) records an insight.
  await new Promise((resolve) => setTimeout(resolve, 3000));
  const shop = projects[0];
  const spikeKey = await call('POST', '/keys', { token, body: { projectId: shop.project.id, label: 'Production' } });
  if (spikeKey.status === 201) {
    const spikeAt = Date.now();
    const spike = Array.from({ length: 12 }, (_, i) =>
      request(shop.service, spikeAt - i * 1000, { method: 'GET', endpoint: '/api/search', statusCode: 200, latencyMs: rand(1800, 2600) }),
    );
    await sendLogs(spikeKey.data.plaintextKey, spike);
    await call('DELETE', `/keys/${spikeKey.data.keyId}?projectId=${shop.project.id}`, { token });
  }

  const requests = totals.reduce((n, t) => n + t.requests, 0);
  const rum = totals.reduce((n, t) => n + t.rum, 0);
  console.log(
    `\nSent ${requests.toLocaleString()} requests and ${rum.toLocaleString()} browser events to ${projects.length} projects in ${Math.round((Date.now() - started) / 1000)} s.`,
  );
  console.log(`Sign in at the dashboard as ${DEMO.email} (password: see DEMO_PASSWORD in scripts/dev-seed.mjs).`);
  console.log('Aggregates appear within seconds (a large seed takes a minute or two); alerts are evaluated once a minute.');
}

main().catch((error) => {
  console.error(`dev-seed failed: ${error.message}`);
  process.exit(1);
});
