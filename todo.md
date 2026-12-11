# TODO

Priority-ordered: **top = do first**. Pick from the top of **Now**.

- When an item is finished, move it to **Done** with the date (newest first), remove its entry from `docs/known-issues.md`, tick it in `plan.md`, and turn its expected-failure test into a normal test.
- When new work is discovered, insert it at the right priority, not at the bottom.
- `KI-n` = entry in [`docs/known-issues.md`](docs/known-issues.md). `Pn` = phase in [`plan.md`](plan.md).

_Last updated: 2026-12-12_

---

## Now: from the 2026-12-10 UI/UX review (P1)

_All done (see Done)._

## Next: launch blockers (P1)

_KI-7 recurring billing (autopay), per-org subscriptions and invoices, planned for Phase 5 (subscription periods are done). Design reference: the billing episodes (12–15) of CodeWise "Go Microservices: Build a SaaS Backend From Scratch" (code: github.com/dev-marker/pulse): subscription state machine, integer money, gap-free invoice numbers, proration, payment webhooks, dunning as a durable workflow._

## Soon: UI/UX before inviting users (P2)

_All done (see Done)._

## Then: restructure (P2 phase)

1. [ ] Extract `packages/contracts` (Zod schemas, endpoint paths, message types); delete duplicated endpoint maps.
2. [ ] Extract `packages/platform` + composition roots; remove module-level singletons.
3. [ ] Split `apps/api` and `apps/worker`.

## Later: cleanup (P3)

1. [ ] **Vitest 4** (dev-only advisories in Vitest 3's tinypool/mocker/glob). Vitest 4 measures coverage through the AST and reports branches at 69 % where Vitest 3 says 86 %, so the coverage thresholds need re-baselining: needs the owner's sign-off, not a silent change.

## Backlog: product (P3–P7, see plan.md)

- [ ] Orgs, invitations, 2FA; optionally require a verified email for owner actions (P4a)
- [ ] Email / Slack / PagerDuty notification channels (P4b)
- [ ] Request-capture middleware in the SDKs (Express, Fastify, Nest, Next; Flask, FastAPI, Django) with batching and flush-on-exit. Today users copy a per-request snippet from Overview; the SDKs only offer a raw `ingest` call (P4d)
- [ ] OTLP ingest + real distributed traces (P4c)
- [ ] ClickHouse migration + mergeable percentiles + rollup tiers (P3); prune or partition Postgres aggregates, insights and alert events (KI-53)
- [ ] Error tracking, uptime checks, status pages, infra metrics (P4c). For uptime checks: schedule in Postgres with claimed turns, fair claiming so one tenant can't starve others, backpressure (course episodes 9–11)
- [ ] OpenAPI spec + cursor pagination (P4e)
- [ ] Usage metering, plans in DB, org subscriptions, entitlements and feature flags (P5; course episodes 16–19: entitlements as data with a cached client, kill-switch flags, usage counted once, quotas rebuildable from the source of truth)
- [ ] Self-instrumentation, backups, Helm chart, security scanning (P6)
- [ ] Load tests with k6 (P3)
- [ ] Docs site, SDK 1.0 publish, branding, terms/privacy, beta program (P7)

---

## Done

- [x] 2026-12-12: Monitoring-grade Live Traffic, Overview and Logs, checked with real traffic on a new account. Live numbers now come from 5-second buckets in Redis (`shared/live/live-window.ts`): throughput, error rate and latency over the last 10 s, a 5-minute series, the busiest endpoints of the last minute and the real count of firing alerts. Before, throughput came from one counter whose expiry every batch extended, so steady traffic showed an ever-growing rate; per-endpoint "p99" was the average latency of all endpoints; and "alerts firing" was always 0. Live Traffic was rebuilt: Live/Paused/Reconnecting status, Pause, sparkline stat cards, requests and latency per 5 s, a live request tail with an "Errors only" filter, busiest endpoints and anomalies. Overview has sparklines, "—" instead of 0 % on empty projects, and a full endpoints table (requests, error rate, avg, p99) linking to Logs. Logs rows are denser, with coloured status and slow durations. One colour rule everywhere (`shared/format/severity.ts`). The header shows "N alerts firing" / "All clear", Alerts in the sidebar shows a count, and unconfirmed accounts see a banner with a resend link. Ingest accepts fractional `latencyMs` (rounded); the Node `performance.now()` timings the SDK users send were rejected as a whole batch. New `npm run demo:app`: an SDK-instrumented shop with a scripted incident. Verified end to end: the checkout alert fired at 20 % errors (24/120), the header and sidebar turned red, slow search showed on Live, Overview and Logs; stored and aggregated counts matched with no duplicate request IDs
- [x] 2026-12-12: Account recovery (P4a). Forgot / reset password and email confirmation with single-use emailed links (only SHA-256 stored, reset 60 min, verification 24 h, a new link retires older ones, throttled per user); emails go through the transactional outbox to an SMTP mailer (`SMTP_URL`; printed to the log in development, refused rather than logged in production). A reset signs out every session (refresh tokens issued before it are refused). Sign-up queues the confirmation email in the same transaction; changing the email makes it unverified; OAuth sign-ups start verified. Login, sign-up and the recovery endpoints are rate limited per email and per IP (`AUTH_RATE_LIMIT_RPM`). New pages `/forgot-password`, `/reset-password`, `/verify-email`, a "Forgot password?" link on sign-in, and verified status with a resend button in Settings. Tests: unit (service, repository, mailer, limiter, controller), integration against real Postgres (single use, expiry, concurrent use, session revocation, no account discovery), e2e for both flows plus axe scans of the new pages
- [x] 2026-12-11: Dashboard redesign for a professional, trustworthy look. New design tokens (slate surfaces, one blue accent, colour reserved for status, all text AA on every surface) defined once in `globals.css`; shared `PageHeader`/`Panel`/`StatCard`/`Badge`/button styles on every page; grouped sidebar (Monitor, Respond, Configure); timeframe picker only where it changes the data. Charts rebuilt on one `TimeSeriesChart`: a labelled y-axis with round whole-number ticks, every hour of the window (a single busy hour used to fill the whole width), errors stacked in red on requests instead of a second hidden scale, latency in its own chart (Live Traffic mixed req, ms and % on one axis), status breakdown green/teal/amber/red (2xx was red). Web Vitals graded on Google's thresholds with a visible scale. Removed the Traces page (a second copy of Logs that implied distributed tracing) in favour of `/requests/:id`; `/ai-insights` is `/insights`; old URLs redirect. Fixed invisible text (border colours used as text), a blank landing-page chart, "0 req/hour" for one request a day, and hype copy. e2e: 56/56 including axe WCAG scans and phone layouts
- [x] 2026-12-11: Browser walkthrough of every page with seeded data, numbers cross-checked against the raw databases (totals, errors, top endpoints, status split, page views, visitors, countries: all exact; percentiles within histogram precision). Fixed: a developer was offered key generation/revocation and alert pause/delete/create that the API refuses (KI-52 for Keys and Alerts, e2e `roles.spec.ts`); revoking an ingest key took one click with no confirmation; key badges said "Non-Prod"/"Critical" for the plan; a firing alert resolved itself when traffic stopped (silence is often the outage), now it keeps its state without data
- [x] 2026-12-11: One time window everywhere: "last N hours" starts at the top of the UTC hour N hours ago on every page. Before, Overview and Web Analytics dropped the oldest hour ("last hour" at 11:01 showed one minute) and disagreed with the Logs page's totals; the dashboard had three copies of the range code in local time
- [x] 2026-12-11: Load test (`npm run test:load`, also in CI): concurrent ingest, browser analytics and dashboard reads with exact data-integrity checks (no loss, no duplicates under 7,000 events/s). Found and fixed: the Logs page scanned every log in its window twice; now once, from a covering index (2.6× less work, index-only scan pinned by an integration test). Capacity per process documented in testing-strategy.md
- [x] 2026-12-11: Dependency security: production `npm audit` went from 20 findings (5 critical: mongodb, mongoose, next, proxy-addr IP spoofing, cross-spawn) to 0 (Next 16.5.1, socket.io-client 4.8.4, `ws` 8.23.2 override, patch updates); CI now fails on any vulnerable shipped dependency. Lint tooling and esbuild updated; `rimraf` replaced with `fs.rmSync`
- [x] 2026-12-11: Subscription periods (KI-7, part): a payment buys 30 days of PRO instead of PRO forever; paying early extends the period; an ended period counts as FREE everywhere the plan is read (no job needed), and the cached tier never outlives it. Existing PRO rows keep 30 days from their last payment (migration 0014). Billing shows "Paid until"
- [x] 2026-12-11: Terms of service and privacy policy (KI-51) at `/terms` and `/privacy`, written from what the code actually collects and keeps; linked from the footer and sign-up; operator name and contact from `NEXT_PUBLIC_OPERATOR_NAME`/`_CONTACT`, with a visible note when unset. A starting point to review before launch, not legal advice. Footer section links now work from every page
- [x] 2026-12-11: Request-log client IPs are hashed with a server-keyed HMAC; the previous unkeyed `sha256(ip:project:date)` could be reversed by trying every IPv4 address
- [x] 2026-12-11: Server unit coverage 80.5 % lines (outbox store, RUM key routes, project rename); thresholds raised to 80/86/79/80 %
- [x] 2026-12-11: Rename a project: `PATCH /projects/:projectId` (owners; audited with old and new name), TS and Python SDK methods, editable name in Settings for owners (the header switcher follows without a reload)
- [x] 2026-12-11: `TRUST_PROXY` (KI-54): forwarded IPs and CDN country/region headers are used only behind configured proxies; `true` is refused. Fixes client-chosen visitor identity and country in browser analytics, and per-proxy rather than per-client IPs for rate limits and the audit log behind a load balancer
- [x] 2026-12-11: Dashboard review with a seeded demo (`npm run dev:seed`), every page at desktop and phone width. Fixed: Live Traffic showed a 0.00% error rate next to "60 errors" (last-minute rate under a timeframe label) and an empty error stream (it filtered the newest 40 requests in the browser; the logs API now takes `statusClass=error`); the same anomaly listed twice; Overview's 24-hour chart labelled with its first five buckets; Web Analytics counting web vitals as sessions and summing per-page unique counts (sessions outnumbered page views; now merged HyperLogLogs per window, from page views only) and averaging vitals without weighting; anomaly detection missing a spike whose batch crossed a minute boundary; copying a key copied the masked text; Carto tiles showing "API KEY REQUIRED" (country list by default, optional tile provider); Insights widening the page on phones. Also: one latency/percent format everywhere, project names instead of raw IDs, made-up status chrome removed (login footer, "Ops OS v3.8.1", fake Live badges), neutral HTTP method colours, read-only settings no longer look editable, clearer key page copy. New e2e checks for the error stream and phone layouts
- [x] 2026-12-10: Formatting and coverage gates: Prettier for TS/JS/CSS (one repo-wide reformat, CI `format:check`, commit in `.git-blame-ignore-revs`); server coverage thresholds as a ratchet at the current baseline (78/85/76/78 %); 80 % lines remains the target
- [x] 2026-12-10: Postgres row-level security (ADR-0002 item 6, migration 0013): authenticated requests query as `apexmonitor_tenant` with their projects in transaction-local settings; policies on every tenant table, the `hourly_apdex` view switched to `security_invoker` (it bypassed policies). Cross-tenant leak test covers every table with a `project_id` (reads, updates, deletes, inserts, explicit transactions) and fails for a table without a policy. Falls back to app-level checks, with a warning, where the role can't be created
- [x] 2026-12-10: Transactional outbox (ADR-0006): an alert transition commits its event and its notifications (`outbox` rows) in one statement; `OutboxRelay` in every replica delivers them at least once (SKIP LOCKED claims with a lease, backoff retries for ~3 h, failed rows kept with their error). Webhooks carry `eventId` and `X-ApexMonitor-Event-Id` for dedupe. Migration 0012
- [x] 2026-12-10: One route per operation (ADR-0007): `POST /auth/register`, `/auth/login`, `/auth/logout`, `POST /keys` and `POST /keys/rum`, members under `/projects/:id/members`. The old paths are deprecated aliases served by the same code with `Deprecation`/`Sunset`/`Link` headers until at least 2027-06-30. One login and one key-issuing implementation (the users-module login and the `proj_` key generator are gone). Dashboard, TS SDK (same method signatures) and smoke scripts use the canonical routes; the smoke scripts work again (KI-23)
- [x] 2026-12-10: ADRs 0002–0005 accepted (tenancy, API/worker split, ClickHouse, OTLP); new ADR 0006 (transactional outbox) and 0007 (canonical routes and deprecation policy)
- [x] 2026-12-10: Landing copy describes what ApexMonitor does (no multi-cluster, gRPC, 1 s resolution or fake trace spans; mock panels marked sample data); landing has the site navbar and footer; real page title and sign-in/sign-up subtitles; dates spell out the month; development servers issue `pk_test_` keys; the builder credit moved from the dashboard sidebar to the public footer (KI-51, partly)
- [x] 2026-12-10: Users routes (`/users/register`, `/login`, `/me`, members) answer in the standard envelopes with their specific error codes, a readable message and `requestId`; Settings disables role/remove for the only owner and for non-owners (with the reason), confirms removal, and shows the API's error message (KI-52)
- [x] 2026-12-10: Accessibility: every public and dashboard page and the dashboard dialogs pass axe-core WCAG 2.1 A/AA in the browser tests. Fixed contrast (dark text on brand orange, lighter greys), labels for every select and modal input, linked login labels, named icon buttons, real dialogs (`role=dialog`, `aria-modal`), `aria-pressed` timeframe buttons, `aria-current` nav, a timeframe picker on phones. Removed links to pages that don't exist (Forgot password, Terms, Privacy) and four unused mock components (KI-50)
- [x] 2026-12-10: Onboarding on Overview: an empty project shows a first-request guide (create an ingest key in place, curl / Express / Python snippets filled with the API URL and key, waits for the first request and disappears when it arrives). All three snippets were run against the real API; the browser test runs the curl one (P4d, part)
- [x] 2026-12-10: Retention and limits shown are the ones enforced: one `LOG_RETENTION_DAYS` constant drives the `api_logs` TTL index and `projects.log_retention_days` (Billing now shows it), raw RUM TTL from `RUM_RAW_EVENT_RETENTION_DAYS`, and the project list reports the plan and ingest limit ingest really applies (owner tier, `RATE_LIMIT_RPM`) instead of stored defaults; runbook for changing retention. KI-53 narrowed to Postgres aggregates being kept forever (P3)
- [x] 2026-12-10: Honest headline metrics: Overview shows total requests with a req/min (or req/hour) rate instead of a 24 h-average RPS that read 0.00; Live Traffic throughput in req/min; Apdex treats every error the error rate counts (status ≥ 400) as frustrated; unknown regions read "Unknown" instead of `XX` (KI-49)
- [x] 2026-12-10: No dead controls: header search opens Logs with the term, bell links to Alerts, help to the docs; Insights is a real page listing detected latency anomalies with a link to their logs; sign-in pages show OAuth buttons only for configured providers (new `GET /auth/oauth/providers`); landing/about/footer links all go somewhere, the fabricated "PulseAI" cards and `/about` fake pricing tiers are gone; Settings "Enhance Security" removed; unused mock AI-insights components deleted (KI-48)
- [x] 2026-12-10: Forms show the real error: sign-up field errors next to each field and readable codes (e.g. email taken), required key/project names with visible API errors, clear messages when the API is unreachable or `NEXT_PUBLIC_API_URL` is missing (build warns), token refresh times out, alert Save no longer waits on the list refetch (KI-47)
- [x] 2026-12-10: Browser (RUM) keys from the dashboard: create with an origin allow-list (key + SDK snippet shown once), list, revoke (new `GET /keys/rum`, `DELETE /keys/rum/:id`); Web Analytics empty state links to setup (KI-45)
- [x] 2026-12-10: Overview latency distribution shows P50/P95/P99 merged server-side from histograms (`/metrics/overview` summary) instead of percentiles of hourly averages (KI-44)
- [x] 2026-12-10: Request detail shows only the measured request span (no invented app/Postgres/network spans) and says why there's no breakdown; page renamed "Request Detail" (KI-25)
- [x] 2026-12-10: No made-up numbers: removed Overview CPU/MEM, Live Traffic Compute Load and Detection Confidence, Web Analytics "current visitors", fake bounce rate, static sparkline and health badge, and Keys "network health"/`KEY_GOVERNANCE`. `/metrics/operations` returns `sdkVersions` instead of SDK versions disguised as cluster `nodes`; status ring and web vitals have real empty states (KI-43)
- [x] 2026-12-10: Billing shows the project's real plan and ingest limit; removed the personal UPI/QR support card (and its third-party QR request) and four unused mock billing components. Landing pricing replaced with a single "Free during beta" card listing what exists; removed made-up social proof (KI-46)
- [x] 2026-12-10: Refresh token only travels as the httpOnly cookie: removed from register/login/refresh/OAuth-exchange bodies (and the `token` alias); `/auth/refresh` no longer accepts a body token (KI-42)
- [x] 2026-12-10: Merged the security / data-loss / launch-blocker branches into `main` (#2); browser-sdk and integration tests resolve `@apexmonitor/sdk` from source so CI no longer needs a prior SDK build (#3)
- [x] 2026-11-11: Trace detail page never loaded a trace ("Trace Not Found" for every request): it read Next 16 route `params` synchronously, so the ID was `undefined` and no request was made. Found by new browser tests for logs (status filter → View Trace), the trace explorer and alert rules; seven unused mock log/trace components removed, log filters labelled
- [x] 2026-11-11: API/RUM key errors use the standard envelope with `requestId`; a key check that fails because the database or Redis is down is now a retryable `503` + `Retry-After` instead of a `401` that made SDKs drop the batch (KI-23, part)
- [x] 2026-11-11: Web uses one client-state library: the auth session moved from Redux to a Zustand store (still memory-only); Redux packages and the empty `turbo.json` removed (KI-31)
- [x] 2026-11-11: Anomaly detection uses time-based baselines: per-minute latency histograms per method + endpoint (by request timestamp), p99 vs a 30-minute baseline, noise floors, 5-minute cooldown per endpoint; a flat baseline no longer hides spikes (KI-27)
- [x] 2026-11-11: Dropped the unused `five_minute_metrics` table (migration 0011); rollup tiers are planned with ClickHouse (KI-24)
- [x] 2026-11-11: Web lint is warning-free and now fails on warnings; logs and traces reload on live traffic at most every 5 s instead of on every 2 s pulse
- [x] 2026-11-11: Browser tests with Playwright (`npm run test:e2e`, CI job `browser-tests`): login redirects, sign-up, cookie session restore, sign-out, keys, ingest → overview, revocation, live traffic. They found the live-view websocket bug (KI-41) and a stale project list after creating a project on the Keys page (fixed); icon-only key buttons and the account menu got accessible names (P2d)
- [x] 2026-11-11: Live views (live traffic, logs, traces) never received updates: their websocket join sent no access token and the server refused it. Shared `connectProjectSocket` sends the token, refreshes once on an unauthorized join, and shows LIVE only after `join:ok`; unused mock `MetricCards` removed (KI-41)
- [x] 2026-11-11: Web route protection: `proxy.ts` (Next 16) redirects signed-out visitors on the server when the refresh cookie is visible (opt-in `WEB_SESSION_COOKIE_CHECK`); every login redirect keeps `?next=` with an open-redirect guard (KI-30)
- [x] 2026-11-10: Multiple replicas: event bus bridged through Redis pub/sub, one alert pass per minute cluster-wide (Redis lock), competing queue consumers; Socket.IO adapter deliberately not used (KI-20)
- [x] 2026-11-10: CI: Node 24 from `.nvmrc`, ESLint for server + SDKs + web in CI (42 web errors fixed), server coverage report as an artifact
- [x] 2026-11-10: Production compose stack (`infra/compose`): datastores without published ports, one-shot migrate job, API, dashboard; web Docker image (Next standalone); CI builds both images and validates the compose file
- [x] 2026-11-10: Web auth: tokens no longer in localStorage (access token in memory, refresh token httpOnly cookie, CSRF header on cookie refresh, configurable cookie flags); failed refresh clears state and redirects to /login (KI-17, KI-40)
- [x] 2026-11-10: Rate limiting counts events in a sliding window (atomic Lua), refused batches cost nothing, 429 carries Retry-After/X-RateLimit-*, FREE tier cached, live counters pipelined (KI-19)
- [x] 2026-11-10: Graceful shutdown on SIGTERM/SIGINT: /ready 503, finish HTTP requests, drain queue consumers, stop alert loop and websockets, close all connections, time-boxed (KI-21)
- [x] 2026-11-10: Migration runner: numbered files in `scripts/migrations`, tracked in `schema_migrations`, advisory lock, per-file transactions; auto-applied in dev, production refuses to start with pending ones; `npm run db:migrate` / `node dist/migrate.js` (KI-15)
- [x] 2026-11-10: Endpoint/RUM path normalisation: whole ID segments only (number, UUID, ObjectId, ULID, long hex), query/hash stripped; shared `shared/utils/route.utils.ts` (KI-37)
- [x] 2026-11-10: SDK fixes: `x-idempotency-key`, no retry on 409 / caller abort / unsafe POSTs, automatic idempotency keys for ingest, Python `x-rum-key` + `revoke_key(project_id)`, removed nonexistent metrics endpoints, TS alerts helpers (KI-33, KI-34, KI-11, KI-12)
- [x] 2026-11-10: Member roles limited to owner/developer (Zod + DB check); the last owner can't be demoted; web settings use the same roles (KI-38)
- [x] 2026-11-10: Malformed JSON → 400, body over 2 MB → 413, bad charset → 415; missing bodies treated as {}; login validated with Zod (KI-39)
- [x] 2026-11-10: Alerts page in the dashboard: create rules, see ok/firing state and last value, pause/resume/delete, trigger history (KI-18 complete; email delivery stays in Phase 4b) (KI-18)
- [x] 2026-11-10: Alerts backend: rules CRUD API, ok/firing state (notify on trigger and resolve only), evaluation over raw logs in the real window, owner-only writes (KI-18, backend)
- [x] 2026-11-10: Billing config: no built-in sandbox credentials (billing off → 503), production boot guard, merchant/endpoint from config, redirect from `FRONTEND_URL`, bad webhook signature → 401 (KI-7, config part)
- [x] 2026-11-10: PHONEPE_* and RUM_RATE_LIMIT_RPM validated by the Zod config; nothing reads process.env directly any more (KI-14)
- [x] 2026-11-10: Browser SDK sends the server's RUM schema (page_view / web_vital / heartbeat, top-level path, ttfb/fcp/lcp); unit tests validate its output with the server's Zod schema (KI-10)
- [x] 2026-11-10: Hourly metrics: UTC buckets (KI-9); exact weighted averages and mergeable histogram percentiles (~5%) in rows and in dashboard/alert queries (KI-8, KI-9)
- [x] 2026-11-10: Server Docker image builds from the repo root with the workspace lockfile; Node 24, non-root, healthcheck, no .env in the image; CI builds it (KI-22)
- [x] 2026-11-10: Production build: esbuild bundles the server (aliases resolved) into `dist/bootstrap.js`; `npm start --workspace=apps/server` boots it (KI-13)
- [x] 2026-11-10: Ingest answers 202 only after RabbitMQ confirms the batch (503 + Retry-After otherwise); per-consumer channels; automatic reconnect with backoff; failed batches release their idempotency key (KI-16)
- [x] 2026-11-10: Keys found by an HMAC lookup hash instead of the collision-prone 10-char prefix; legacy keys tried by prefix and backfilled on first use (KI-26)
- [x] 2026-11-10: Paid checkouts upgrade the right user: checkouts recorded in `billing_checkouts` and matched by transaction id and amount; replays are no-ops (KI-36)
- [x] 2026-11-10: OAuth callback redirects with a 60 s single-use code; the web app exchanges it via `POST /auth/oauth/exchange`; tokens never appear in URLs (KI-4)
- [x] 2026-11-10: Revoked API keys stop working immediately; key cache named by sha256, never the raw key; RUM origin allow-list enforced on cache hits (KI-5)
- [x] 2026-11-10: Dead-letter queues bound to `dlq.exchange`; rejected or expired messages are kept and their depth shows in `/ready` and `/metrics/system` (KI-32)
- [x] 2026-11-10: Request logs redact auth headers, API/RUM keys, cookies, issued tokens, redirect locations and secret query params (KI-35)
- [x] 2026-11-10: Webhook SSRF guard: https only, public addresses only (checked at connect time), no redirects, 5 s timeout (KI-6)
- [x] 2026-11-10: Test suites: server unit (381) and integration (79, real infra), web (12), TS SDK (58), browser SDK (7), Python SDK (14); CI unit + integration jobs; expected-failure tests for every known defect (KI-28)
- [x] 2026-11-10: `.env` file optional; env vars validated by Zod (KI-14, part)
- [x] 2026-11-10: Refresh/OAuth-state tokens rejected as access tokens; per-type signing keys in `shared/auth/tokens.ts` (KI-3)
- [x] 2026-11-10: Ingest tenant isolation: project taken from API key, mismatching body `projectId` → 403 (KI-2)
- [x] 2026-11-10: Docs, plan, todo and `.gitignore` committed and merged to `main`
- [x] 2026-11-10: Root `.gitignore` added (KI-1)
- [x] 2026-11-10: `.env.example` added at repo root
- [x] 2026-11-10: Root assistant instructions file with conventions and git attribution rules
- [x] 2026-11-10: `plan.md` shipping roadmap
- [x] 2026-11-10: `docs/` restructured: architecture, reference, guides, operations, ADRs, known issues
- [x] 2026-11-10: `README.md` rewritten with correct env vars, ports, and paths
