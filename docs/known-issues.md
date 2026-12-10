# Known Issues

_Audited: 2026-11-10 against commit `debac85`; KI-33 to KI-40 found by the test suite; KI-42 to KI-52 found by a hands-on UI/UX review on 2026-12-10 against `1ee7846`._

Every issue that can be expressed as a test has an expected-failure test (see `docs/guides/testing-strategy.md#known-bug-tests`). Fixing an issue makes its test pass, which the runner flags until the test is converted to a normal one.

Each issue has an ID referenced from [`plan.md`](../plan.md). When you fix one, delete its entry in the same PR (git history keeps the record) and update the plan checkbox.

**Severity**

| Level | Meaning |
|---|---|
| **P0** | Security hole or cross-tenant data exposure. Fix before anyone else touches the system. |
| **P1** | Blocks launch: wrong data, data loss, or a core flow that does not work. |
| **P2** | Must fix before real traffic or multiple replicas. |
| **P3** | Cleanup / consistency. |

---

## P0

_None open._

---

## P1

### KI-42 Refresh token is returned in JSON bodies
`POST /users/register` (`modules/users/user.controller.ts`), `POST /auth/login` and `POST /auth/refresh` (`modules/auth/auth.controller.ts`) send `refreshToken` in the response body as well as the httpOnly cookie, and `/auth/refresh` accepts it from the body. Any script on the dashboard origin can read a 30-day credential, which undoes the cookie-only session (KI-17 fix).
**Fix:** drop `refreshToken` (and the duplicate `token`) from browser-facing bodies; read the refresh token from the cookie only. If SDK/CLI clients need body tokens, give them a separate, explicitly opted-in flow.

### KI-43 Dashboard shows made-up numbers
- Overview › Cluster Health › Resource Utilization: CPU = `apdex*70+20`, MEM = `errorRate*4+58` (`features/overview/ui/OverviewExplorer.tsx`). Shows "CPU 90% / MEM 58%" with zero data.
- Overview › Cluster Health "nodes" are Mongo logs grouped by `sdkVersion` and renamed `edge-<version>-n` (`metrics.repository.ts` `nodesAgg`).
- Live Traffic › Compute Load = `avgLatency*0.7` capped at 99.9 (`features/traffic/ui/LiveThroughputCard.tsx`); Detection Confidence is a constant 94.2 or `90+1.1×insights` (`AnomalySidebar.tsx`); "CORE v2.4" badge.
- Overview › Status Breakdown ring always reads "100%" and renders fully red (5xx colour) when there is no data.
- Web Analytics shows "GOOD" web vitals and a non-empty sparkline at 0 page views; "System Health: Optimal" badge.
- Keys: "Network health 100.00%" with no keys, 0.00% with one key created seconds ago; plan box titled `KEY_GOVERNANCE`.
**Fix:** remove widgets with no real data source (or wire real ones); every metric shows an explicit empty state when there's no data.

### KI-25 Trace waterfall spans are invented
`modules/traces/traces.repository.ts` builds four spans for every request log ("Application Handler" / `app-service`, "Database Query" / `postgres`, "Response Transfer" / `edge-network`) with durations derived from the log's latency. Requests that never touch a database show a Postgres span. There are no real spans, parent/child relationships or propagation (the `traceId` is the server `reqId`).
**Fix:** until OTLP ingest (plan 4c) lands, show a single "request" span and label the page "Request detail", not "Trace".

### KI-44 Overview "Latency Distribution" percentiles are wrong
`OverviewExplorer.tsx` computes P50/P90/P99 by sorting the hourly *average* latencies of the series. With one or two buckets all three equal the same average (203 ms shown next to a 2148 ms P99 card). Same class of error as KI-8, reintroduced client-side.
**Fix:** return p50/p90/p99 from the API using `sqlLatencyPercentile()` over the histogram; the client only renders.

### KI-45 No way to create a RUM key in the dashboard
`/rum-keys` exists server-side but `apps/web` never calls it; the Keys page only issues ingest keys. Web Analytics can't be set up without curl, and the page has no setup instructions.
**Fix:** RUM key section on the Keys page plus a copy-paste browser SDK snippet in Web Analytics' empty state.

### KI-46 Billing page shows a personal UPI ID
`/billing` renders a hard-coded personal UPI handle and QR code as "Support via QR", while the landing page advertises $0 / $49 / Enterprise plans and the PhonePe backend is unused. Exposes personal data and contradicts the pricing shown to buyers.
**Fix:** remove the UPI block; show the real plan (Free) and either hide pricing on the landing page or wire checkout (Phase 5).

### KI-7 Billing has no subscription lifecycle
`modules/billing/*`: one successful payment upgrades the user to PRO forever. There is no billing period, renewal, expiry or downgrade, and billing is per user, not per org. (Configuration was fixed: no sandbox fallbacks, production guard, redirect from `FRONTEND_URL`, 401 on bad signatures.)
**Fix:** plan Phase 5 (real subscriptions).

---

## P2

### KI-47 Forms hide the real error or fail silently
- Sign-up shows "Failed to create account." and drops the API's `fieldErrors` (e.g. password < 8 chars, name < 2 chars). `app/(auth)/register/page.tsx`.
- Keys › Generate API Key: the label input shows a placeholder that looks like a value; with it empty, "Generate Key" does nothing and shows nothing.
- Without `NEXT_PUBLIC_API_URL` the dashboard silently calls its own origin and every request 404s; nothing tells the developer why.
- Observed once: Alerts › Save stayed on "Saving…" although the rule was created (201) and fired; the list didn't refresh until reload. Not reproduced on a second try; happened ~20 min after sign-up (access-token expiry is 15 min).
**Fix:** surface `details.fieldErrors` next to fields; client-side validation for required fields; fail fast in dev when `NEXT_PUBLIC_API_URL` is unset; investigate the alert-save hang around token refresh.

### KI-48 Controls that do nothing
Header "Search traffic logs…", notification bell and help button (`shared/layout/AppShell.tsx`, no handlers); landing "Explore Sandbox" and every pricing / "Deploy" CTA except "Start Free Trial"; Settings "Enhance Security" (2FA/SSL/IP allow-listing don't exist); Insights is a "Coming soon" page although the server already produces anomaly insights; Sign-up Google/GitHub "(soon)". Keys footer "API Status" links to `/logs`.
**Fix:** wire them or remove them before launch.

### KI-49 Misleading headline metrics
- Overview "Requests (RPS)" is the timeframe average, so 400 requests in 24 h shows `0.00`.
- Apdex ignores errors: 13 % error rate still reads `0.91 Healthy` (standard Apdex counts errored requests as frustrated).
- Regions without geo data show as `XX`.
**Fix:** show requests per minute or total with the rate as secondary; count status ≥ 500 (or ≥ 400, documented) as frustrated; label unknown region "Unknown".

---

## P3

### KI-23 Duplicate and misplaced routes
- `/auth/login` and `/users/login`, `/auth/logout` and `/users/logout` both exist.
- Ingest-key issuance exists at both `POST /auth/keys` and `POST /keys`.
- Member management lives at `/users/:projectId/members` instead of `/projects/:projectId/members`.

### KI-50 Accessibility gaps
Sidebar links (collapsed state) and the bell/help buttons have no accessible name; sign-up inputs are named by placeholder, not their visible labels; password-visibility toggle is unnamed; time-range buttons don't expose `aria-pressed`; placeholders are styled like values (Endpoint filter, key label). Timeframe picker is hidden below `md`, so phones can't change range.

### KI-51 Copy, branding and polish
Landing still says "PulseAI™", claims multi-cluster, gRPC/message-queue propagation, 1 s resolution and ML predictions that don't exist, and has no header nav or log-in link; page title is "Observability Platform". Footer reads "ApexMonitor Systems 2024". Sign-up subtitle "Observatory access". Default project name is "<first word>'s Project" ("UI's Project"). Dates render as `10/12/2026` (ambiguous; use ISO or locale month names). Local-dev keys are prefixed `pk_live_`. Live Traffic map shows the Carto "API KEY" watermark instead of tiles. Sidebar shows a "Made by" credit inside the product.

### KI-52 Inconsistent response shapes
`POST /users/register` returns a bare object and `EMAIL_IN_USE` / `CANNOT_DEMOTE_LAST_OWNER` / `CANNOT_REMOVE_LAST_OWNER` return `{error}` without the standard envelope and `requestId` (`modules/users/user.controller.ts`). Settings offers the sole owner "change role" / "remove" controls that the API then rejects.
