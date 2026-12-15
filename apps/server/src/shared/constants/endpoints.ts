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
    slos: '/slos',
    analysis: '/analysis',
    invitations: '/invitations',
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
    /** Second step of a sign-in when two-factor is on: { mfaToken, code } → session. */
    loginMfa: '/login/2fa',
    /** Signed in: two-factor settings. */
    mfa: '/2fa',
    mfaSetup: '/2fa/setup',
    mfaEnable: '/2fa/enable',
    mfaDisable: '/2fa/disable',
    mfaRecoveryCodes: '/2fa/recovery-codes',
    /** Signed in: where you are signed in, sign one device out, or all but this one. */
    sessions: '/sessions',
    session: '/sessions/:sessionId',
    sessionsRevokeOthers: '/sessions/revoke-others',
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
    /** One endpoint in depth: `?projectId&timeframe&method&endpoint`. */
    endpoint: '/endpoint',
    /** Failed requests grouped by method, endpoint and status. */
    errors: '/errors',
    endpoints: '/endpoints',
    heatmap: '/heatmap',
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
    insights: '/insights',
  },
  logs: {
    root: '/',
  },
  analysis: {
    root: '/',
    ai: '/ai-summary',
  },
  slos: {
    root: '/',
    item: '/:sloId',
  },
  alerts: {
    rules: '/rules',
    rule: '/rules/:ruleId',
    events: '/events',
    remediations: '/remediations',
  },
  insights: {
    root: '/',
  },
  projects: {
    root: '/',
    project: '/:projectId',
    members: '/:projectId/members',
    member: '/:projectId/members/:memberId',
    invitations: '/:projectId/invitations',
    invitation: '/:projectId/invitations/:invitationId',
    /** Owners: who pays for the project (KI-7). */
    billingOwner: '/:projectId/billing-owner',
    /** Owners: the project's change history (audit log). */
    activity: '/:projectId/activity',
  },
  invitations: {
    /** Public, rate limited: { token } → what the invitation is for. */
    check: '/check',
    /** Signed in with the invited address: { token } → join the project. */
    accept: '/accept',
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
