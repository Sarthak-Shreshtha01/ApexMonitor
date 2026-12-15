# Frontend Architecture (`apps/web`)

Next.js **16** App Router, React 19, Tailwind 4. Read `apps/web/AGENTS.md` before changing Next.js APIs: this version has breaking changes relative to older Next.js docs.

## Route groups

| Group | Routes | Notes |
|---|---|---|
| `app/page.tsx` | `/` | Marketing landing (Hero, Features, anomaly insights, Pricing) |
| `(marketing)` | `/about` | |
| `(auth)` | `/login`, `/register`, `/oauth/callback`, `/forgot-password`, `/reset-password`, `/verify-email` | The last three are the account-email pages (`features/auth/ui/*PageClient.tsx`, shared `AuthCard`); they read `?token=`. Settings shows whether the email is verified and can resend the link |
| `(dashboard)` | `/overview`, `/live-traffic`, `/endpoints`, `/endpoints/view?method=&path=`, `/errors`, `/slos`, `/analysis?from=&to=&method=&endpoint=`, `/activity` (owners), `/logs?search=&from=&to=&statusClass=&endpoint=`, `/requests/[id]`, `/analytics`, `/insights`, `/keys`, `/alerts`, `/settings`, `/billing` | Wrapped by `AppShell`. Old addresses redirect permanently (`next.config.ts`): `/traces` → `/logs` (it was a second list of the same requests), `/traces/:id` → `/requests/:id`, `/ai-insights` → `/insights` |

Legal pages `/terms` and `/privacy` live in `(legal)`.

## Directory layout

```
apps/web/
├── app/                      routes, layouts, providers
│   └── providers/            AppProviders (RouteGate, QueryProvider)
├── features/<domain>/        feature slices
│   ├── api/                  *.service.ts: calls apiClient
│   ├── hooks/                TanStack Query hooks
│   ├── state/                Zustand stores
│   └── ui/                   components
├── shared/
│   ├── api/                  apiClient.ts (axios + interceptors), endpoints.ts, errors.ts (readable API errors)
│   ├── layout/               AppShell, PublicNavbar, Footer, RouteGate
│   ├── routes/routes.ts      route constants + PUBLIC_PATHS
│   └── ui/                   Page.tsx (PageContainer, PageHeader, Panel, StatCard, Badge, BUTTON/INPUT classes), charts/ (TimeSeriesChart, tick scale, CHART colours), GeoIP map
└── proxy.ts                  optional server-side redirect to /login (Next 16 "proxy", formerly middleware)
```

The sidebar groups pages into Monitor, Respond and Configure, with "Docs and help" at its foot. The header has the project switcher, a log search (opens `/logs?search=…`), the timeframe picker (only on pages whose data follows it: Overview, Logs, Web Analytics, Keys), an alert status (red "N alerts firing", green "All clear", or "No alerts set"; the Alerts nav item shows the firing count) and the account menu. Until the email is confirmed a banner under the header offers to resend the link.

Live Traffic is always the last 5 minutes: headline numbers over 10 s with 2-minute sparklines, requests and latency per 5 s from `pulse:live`, a live request tail (newest 50, every 2 s, "Errors only" filter), the busiest endpoints of the last minute and recent anomalies; Pause freezes the view without leaving the socket room. Status codes, latencies and error rates use one colour rule everywhere (`shared/format/severity.ts`: 2xx green, 3xx blue, 4xx amber, 5xx red; latency amber from 1 s, red from 3 s; error rate amber above 1 %, red from 5 %).

## Design system

- **Tokens** are defined once, as `@theme` variables in `app/globals.css` (no colours in `tailwind.config.ts`): slate surfaces (`app`, `surface`, `surface-container*`), borders (`outline`, `outline-variant`), text (`on-surface`, `on-surface-variant`, `secondary`, `muted`), one blue accent (`primary`, with dark `on-primary` text) and status colours (`success`, `warning`, `error`). Text colours meet WCAG AA (≥ 4.5:1) on every surface; the e2e axe scan enforces it. `outline*` are border colours: never use them for text.
- **Colour means status.** Blue is volume, green healthy (2xx, good vitals), amber a warning (4xx, needs improvement), red failure (5xx, errors, poor). Nothing healthy is drawn red. SVG and map colours come from `shared/ui/charts/chartColors.ts`.
- **Pages** are `PageContainer` + `PageHeader` (sentence-case title, one-line description, actions) + `Panel`s; numbers are `StatCard`s; statuses are `Badge`s; buttons use `BUTTON.primary` (one per view), `.secondary`, `.ghost` or `.danger`.
- **Charts** use `TimeSeriesChart`: one labelled y-axis with round ticks (`niceTicks`, whole steps for counts), bars stacked so heights compare, every hour of the window present (`fillHourly`, since the API returns only hours with data), and a tooltip on hover or keyboard focus. Values with different units go in separate charts. `LatencyHeatmap` draws requests per hour and latency band (log-scale shade; amber over 500 ms, red over 2.5 s).
- **⌘K / Ctrl+K** (`shared/ui/CommandPalette.tsx`, ranking in `command-search.ts`) opens a palette that jumps to any nav page, any endpoint seen in the last 7 days, another project, or changes the timeframe; the header's "Jump to…" button opens it too.

Feature slices: `alerts` (rules list, rule builder with SLO burn-rate rules and an optional remediation hook in dry run, trigger history with "Analyse what changed" links, and remediation runs on `/alerts`, via `/api/v1/alerts`), `analysis` (incident analysis on `/analysis`: a window against the stretch before it, ranked findings with evidence, breakdowns by endpoint, status, country, SDK version, tag, client and user agent, and an optional AI summary, via `/api/v1/analysis`; `model/links.ts` builds the links from Alerts and Insights), `analytics` (Audience and Speed Insights tabs; `/rum/insights` for engagement and vitals, plus page views by country over time, a country table with visitors, pages per session and LCP, entry and exit pages and the busiest hours), `auth` (sign-in pages show OAuth buttons only for providers listed by `/auth/oauth/providers`), `billing` (current plan and ingest limit from `/projects`; no checkout while the product is free in beta), `dashboard`, `insights` (regressions and improvements against the previous period from `/metrics/endpoints` via `model/changes.ts`, also Overview's "What changed", plus latency anomalies from `/api/v1/insights` on `/insights`), `keys` (ingest keys, plus browser/RUM keys with origin allow-list and an SDK snippet shown once), `logs`, `marketing`, `metrics`, `overview` (while the project has no requests in the timeframe, a first-request guide: create an ingest key, curl / Express / Python snippets from `onboarding-snippets.ts`, polls every 5 s until data arrives), `projects`, `settings`, `slos` (objectives, error budgets and burn rates on `/slos` and an Overview strip, via `/api/v1/slos`), `traces` (request details on `/requests/[id]`, from `/api/v1/traces/:id`), `traffic`.

## State

| Kind | Tool | Where |
|---|---|---|
| Server data | TanStack Query | `features/*/hooks`, `app/providers/QueryProvider.tsx` |
| Auth session | Zustand, **in memory only**: `{accessToken, status}` (`getAccessToken()` etc. for code outside React). The refresh token is the API's httpOnly `refresh_token` cookie | `features/auth/state/auth.store.ts` |
| UI/project selection | Zustand | `features/projects/state/project.store.ts`, `features/dashboard/state/dashboard.store.ts` |

Two client-state libraries are in use; consolidating on one is in plan Phase 1.

## API client

`shared/api/apiClient.ts` (axios):

1. Base URL from `NEXT_PUBLIC_API_URL` (inlined at build time; `next build` warns when it is unset). Requests and the token refresh time out after 15 s.
2. Request interceptor attaches `Authorization: Bearer <accessToken>`.
3. On 401 (non-auth endpoints) it calls `refreshAccessToken()`: `POST /api/v1/auth/refresh` with the cookie (`withCredentials`) and `X-Requested-With: XMLHttpRequest`, no token in the body. Concurrent 401s share one refresh and are replayed with the new token.
4. If the refresh fails, the auth state is cleared (`status: anonymous`) and the browser goes to `/login`.

Error messages for forms come from `shared/api/errors.ts`: `apiFieldErrors(error)` turns the API's `details.fieldErrors` into one sentence per field (shown next to the field), and `apiErrorMessage(error, fallback)` picks the most specific message: field errors, a known error code, the server's message, or an explanation that the API is unreachable or `NEXT_PUBLIC_API_URL` is missing. The fallback is used only when none apply.

Session on page load: nothing is stored in the browser, so `RouteGate` starts with `status: unknown` on dashboard pages and calls `refreshAccessToken()`; it renders the page once `authenticated` or redirects to `/login` when `anonymous`. Login, register and the OAuth callback keep only the access token. The `persist:persistroot` localStorage entry written by older versions is deleted at startup.

Endpoint paths are duplicated in `shared/api/endpoints.ts`. They'll move to `packages/contracts` (plan Phase 2).

## Realtime

Live views (`features/traffic/hooks/useLiveTraffic.ts`, the logs and traces explorers) use `shared/realtime/projectSocket.ts#connectProjectSocket`. It connects `socket.io-client` (websocket transport only) to `NEXT_PUBLIC_WS_URL`, emits `join {projectId, token}` with the in-memory access token on every (re)connect, and passes on `pulse:live` events for that project. The server refuses joins without a valid access token for a member of the project (`join:error`). An unauthorized join (expired token) is retried once after `refreshAccessToken()`. Live traffic shows LIVE only after `join:ok`.

## Auth gating

Two layers, both built on `shared/routes/session-gate.ts`:

1. **`proxy.ts` (server, opt-in).** With `WEB_SESSION_COOKIE_CHECK=true`, a request for a dashboard page without the `refresh_token` cookie is redirected to `/login?next=<page>` before anything renders. The dashboard can see the API's cookie only when both run on the same host, or the API sets `COOKIE_DOMAIN` to a parent domain of both (e.g. `.example.com`). On other layouts leave it off, because the dashboard would never see the cookie and everyone would be sent to /login.
2. **`shared/layout/RouteGate.tsx` (client, always on).** After a page load the session is `unknown`; the gate calls `refreshAccessToken()` (cookie), then renders the page or redirects to `/login?next=<page>`.

After signing in, the login page returns to `?next=` if `safeNextPath` accepts it: a same-origin dashboard path, never an absolute URL, `//host` or a public page. Access control itself is the API: every data call needs a valid access token.

## Environment

| Variable | Used by |
|---|---|
| `NEXT_PUBLIC_API_URL` | apiClient, auth service |
| `NEXT_PUBLIC_WS_URL` | Socket.IO clients |
| `WEB_SESSION_COOKIE_CHECK` | `proxy.ts` (runtime, server only) |

See [../reference/configuration.md](../reference/configuration.md).
