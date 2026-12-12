export const API_PREFIX = '/api/v1';
export const HEALTH_ENDPOINT = '/health';
/** Public component status for the status page and uptime monitors. */
export const STATUS_ENDPOINT = '/status';

export const SERVER_ENDPOINTS = {
  modules: {
    auth: '/auth',
    ingest: '/ingest',
    rum: '/rum',
    metrics: '/metrics',
    users: '/users',
    billing: '/billing',
    projects: '/projects',
    logs: '/logs',
    insights: '/insights',
    keys: '/keys',
    traces: '/traces',
    alerts: '/alerts',
  },
  auth: {
    register: '/register',
    login: '/login',
    refresh: '/refresh',
    logout: '/logout',
    /** Deprecated alias of POST /keys (ADR-0007). */
    keys: '/keys',
    /** Deprecated alias of POST /keys/rum (ADR-0007). */
    rumKeys: '/rum-keys',
    oauthProviders: '/oauth/providers',
    oauthStart: '/oauth/:provider/start',
    oauthCallback: '/oauth/:provider/callback',
    oauthExchange: '/oauth/exchange',
    /** Account recovery (P4a): unauthenticated, rate limited, never reveal whether an email has an account. */
    forgotPassword: '/password/forgot',
    resetPasswordCheck: '/password/reset/check',
    resetPassword: '/password/reset',
    verifyEmail: '/email/verify',
    /** Signed in: email a new verification link to the current address. */
    sendVerification: '/email/verification',
  },
  users: {
    me: '/me',
    /** Deprecated aliases (ADR-0007): register/login/logout live under /auth, members under /projects. */
    register: '/register',
    login: '/login',
    logout: '/logout',
    members: '/:projectId/members',
    member: '/:projectId/members/:memberId',
  },
  metrics: {
    overview: '/overview',
    latency: '/latency',
    operations: '/operations',
  },
  ingest: {
    root: '/',
  },
  rum: {
    root: '/',
    overview: '/overview',
    series: '/series',
    paths: '/paths',
    devices: '/devices',
    geo: '/geo',
    referrers: '/referrers',
  },
  logs: {
    root: '/',
  },
  alerts: {
    rules: '/rules',
    rule: '/rules/:ruleId',
    events: '/events',
  },
  insights: {
    root: '/',
  },
  projects: {
    root: '/',
    project: '/:projectId',
    members: '/:projectId/members',
    member: '/:projectId/members/:memberId',
  },
  billing: {
    checkout: '/checkout',
    webhookPhonePe: '/webhook/phonepe',
    summary: '/summary',
    profile: '/profile',
    autopay: '/autopay',
    autopayCancel: '/autopay/cancel',
    invoice: '/invoices/:number',
    webhookAutopay: '/webhook/phonepe-autopay',
  },
  keys: {
    root: '/',
    stats: '/stats',
    rum: '/rum',
    rumKey: '/rum/:keyId',
    key: '/:keyId',
  },
  traces: {
    root: '/',
    detail: '/:traceId',
  },
} as const;
