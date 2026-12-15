/** Project documentation and source (the repository is public). */
export const EXTERNAL_LINKS = {
  repository: 'https://github.com/Sarthak-Shreshtha01/ApexMonitor',
  docs: 'https://github.com/Sarthak-Shreshtha01/ApexMonitor/tree/main/docs',
  apiReference: 'https://github.com/Sarthak-Shreshtha01/ApexMonitor/blob/main/docs/reference/api.md',
} as const;

/** Logs page, optionally with a search term applied. */
export const logsSearchUrl = (term: string): string => (term ? `/logs?search=${encodeURIComponent(term)}` : '/logs');

export const ROUTES = {
  home: '/',
  auth: {
    login: '/login',
    register: '/register',
    oauthCallback: '/oauth/callback',
    verifyEmail: '/verify-email',
    forgotPassword: '/forgot-password',
    resetPassword: '/reset-password',
  },
  dashboard: {
    overview: '/overview',
    liveTraffic: '/live-traffic',
    /** Every endpoint; one in depth at `endpoint(method, path)`. */
    endpoints: '/endpoints',
    endpoint: (method: string, path: string) => `/endpoints/view?${new URLSearchParams({ method: method.toUpperCase(), path }).toString()}`,
    /** Failed requests grouped by endpoint and status. */
    errors: '/errors',
    logs: '/logs',
    webAnalytics: '/analytics',
    /** One request: timing, metadata, tags. (`/traces/...` links from before redirect here.) */
    requestDetail: (requestId: string) => `/requests/${encodeURIComponent(requestId)}`,
    keys: '/keys',
    alerts: '/alerts',
    /** Service level objectives and error budgets. */
    slos: '/slos',
    insights: '/insights',
    /** Incident analysis: what changed in a window and the likely causes (?from&to&method&endpoint). */
    analysis: '/analysis',
    billing: '/billing',
    /** Printable invoice; numbers contain slashes (AM/26-27/000001), kept as path segments. */
    invoice: (number: string) => `/billing/invoices/${number.split('/').map(encodeURIComponent).join('/')}`,
    settings: '/settings',
    /** Owners: who changed what in the project. */
    activity: '/activity',
    /** Accept an emailed project invitation (`?token=`). */
    invite: '/invite',
  },
  marketing: {
    about: '/about',
    status: '/status',
  },
  legal: {
    terms: '/terms',
    privacy: '/privacy',
    refunds: '/refunds',
  },
} as const;

export const PUBLIC_PATHS = [
  ROUTES.home,
  ROUTES.auth.login,
  ROUTES.auth.register,
  ROUTES.auth.oauthCallback,
  ROUTES.auth.verifyEmail,
  ROUTES.auth.forgotPassword,
  ROUTES.auth.resetPassword,
  ROUTES.marketing.about,
  ROUTES.marketing.status,
  ROUTES.legal.terms,
  ROUTES.legal.privacy,
  ROUTES.legal.refunds,
] as const;
