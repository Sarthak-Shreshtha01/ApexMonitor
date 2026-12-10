export const ENDPOINTS = {
  auth: {
    login: '/api/v1/auth/login',
    register: '/api/v1/auth/register',
    refresh: '/api/v1/auth/refresh',
    logout: '/api/v1/auth/logout',
    oauthProviders: '/api/v1/auth/oauth/providers',
    oauthStart: (provider: 'google' | 'github', mode: 'login' | 'register') => `/api/v1/auth/oauth/${provider}/start?mode=${mode}`,
    oauthExchange: '/api/v1/auth/oauth/exchange',
  },
  user: {
    profile: '/api/v1/users/me',
  },
  metrics: {
    overview: '/api/v1/metrics/overview',
    latency: '/api/v1/metrics/latency',
    operations: '/api/v1/metrics/operations',
  },
  projects: {
    listMine: '/api/v1/projects',
    create: '/api/v1/projects',
    project: (projectId: string) => `/api/v1/projects/${projectId}`,
    members: (projectId: string) => `/api/v1/projects/${projectId}/members`,
    addMember: (projectId: string) => `/api/v1/projects/${projectId}/members`,
    updateMember: (projectId: string, memberId: string) => `/api/v1/projects/${projectId}/members/${memberId}`,
    removeMember: (projectId: string, memberId: string) => `/api/v1/projects/${projectId}/members/${memberId}`,
  },
  logs: {
    list: '/api/v1/logs',
  },
  traces: {
    list: '/api/v1/traces',
    detail: (traceId: string) => `/api/v1/traces/${traceId}`,
  },
  rum: {
    ingest: '/api/v1/rum',
    overview: '/api/v1/rum/overview',
    series: '/api/v1/rum/series',
    paths: '/api/v1/rum/paths',
    devices: '/api/v1/rum/devices',
    geo: '/api/v1/rum/geo',
    referrers: '/api/v1/rum/referrers',
  },
  insights: {
    list: '/api/v1/insights',
  },
  keys: {
    list: '/api/v1/keys',
    stats: '/api/v1/keys/stats',
    create: '/api/v1/keys',
    revoke: (keyId: number) => `/api/v1/keys/${keyId}`,
    rumList: '/api/v1/keys/rum',
    rumCreate: '/api/v1/keys/rum',
    rumRevoke: (keyId: number) => `/api/v1/keys/rum/${keyId}`,
  },
  alerts: {
    rules: '/api/v1/alerts/rules',
    rule: (ruleId: number) => `/api/v1/alerts/rules/${ruleId}`,
    events: '/api/v1/alerts/events',
  },
} as const;
