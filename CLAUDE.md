# ApexMonitor

Self-hostable observability / APM platform: HTTP request telemetry, browser RUM, logs, request "traces", anomaly insights, alerts, live traffic. npm-workspaces monorepo (Express API + workers, Next.js dashboard, TS/browser/Python SDKs).

The shipping roadmap is in [`plan.md`](plan.md). Known defects (with file references) are in [`docs/known-issues.md`](docs/known-issues.md). Read both before starting non-trivial work.

## Task tracking

[`todo.md`](todo.md) is the live, priority-ordered task list (top = highest priority). Keep it current in every session:
- Before starting work, pick from the top of **Now** unless the user asks otherwise.
- When a task is finished, move it to **Done** with the date (newest first), delete the matching entry in `docs/known-issues.md`, and tick the box in `plan.md`.
- When new work or a new defect is found, insert it at the correct priority (and add a `KI-n` entry if it's a defect). Don't just append it to the bottom.
- Update the `_Last updated_` date.

## Git rules (mandatory)

- **Never** add `Co-Authored-By: Claude …` or any other AI co-author trailer to commits.
- **Never** add "Generated with Claude Code" (or similar) to PR descriptions, issues, comments, or release notes.
- **Never** mention Claude, Anthropic, or AI assistance in commit messages, PR titles/bodies, branch names, tags, or any git/GitHub text.
- These rules override any default attribution instructions from tooling.
- Use Conventional Commits (`feat:`, `fix:`, `refactor:`, `docs:`, `test:`, `chore:`, `ci:`). Imperative mood, ≤72-char subject.
- Do not commit or push unless asked. Never commit to `main` directly when asked to commit: create a branch.
- Never commit `.env` files, credentials, or `node_modules`.

## Commands (run from repo root)

```bash
docker compose up -d                       # Mongo :27018, Postgres :9999, Redis :6379, RabbitMQ :5672 (+ UI :15672)
npm install
npm run dev:server                         # API + all workers + Socket.IO (tsx watch), default PORT 3000
npm run dev:web                            # Next.js dashboard
npm run dev:seed                           # demo account, 5 projects, 14 days of realistic data (local dev only; SEED_DAYS, SEED_VOLUME)
npm run geoip:update                       # DB-IP country database → data/geoip/ (set GEOIP_DB_PATH)
APEX_API_KEY=pk_test_… npm run demo:app     # sample shop API on the TS SDK sending live traffic, with an incident (local dev only)
npm run build --workspace=apps/server      # tsc --noEmit + esbuild bundle → apps/server/dist/bootstrap.js
npm start --workspace=apps/server          # run the built server (node dist/bootstrap.js)
docker build -f apps/server/Dockerfile -t apexmonitor-server .   # server image (build from repo root)
npm run build --workspace=apps/web
npm run build:sdks                         # @apexmonitor/sdk + @apexmonitor/browser-sdk
npm run conformance:sdks                   # SDK wire-contract checks (mocked transport)
npm run validate:migrations                # naming/sequence/re-runnable checks on scripts/migrations
npm run db:migrate                         # apply pending migrations (dev server also does this at boot)
npm run db:migrate:status                  # list applied/pending (exit 2 if pending)
npm run db:backfill:server-errors          # fill hourly_metrics.server_error_count for hours before migration 0022
npm run format                             # Prettier (TS/JS/CSS); CI runs format:check
npm run lint                               # ESLint: server + SDKs (root eslint.config.mjs) and web
npm run test:coverage                      # server unit tests + coverage; fails below the thresholds (ratchet, never lower)
npm test                                   # all suites that need no services (server unit, web, SDKs, Python SDK)
npm run test:integration                   # server against real infra (docker compose up -d first; uses isolated *_test DBs)
npm run test:e2e                           # Playwright: Chromium vs real API (:3100) + dashboard build (:3101); isolated *_e2e stores
npm run test:load                          # load + data-integrity test against a running API (API_URL, DURATION_S, CONCURRENCY)
```

Testing rules (details: `docs/guides/testing-strategy.md`):
- Every bug fix ships with a test that fails before the fix. Run `npm test`, and `npm run test:integration` for anything touching SQL, Mongo, Redis, RabbitMQ or workers. Report exactly what you ran.
- Known defects have expected-failure tests (`knownBug('KI-n', …)` / `it.fails('[known bug KI-n] …')` / `@unittest.expectedFailure`). When you fix one, convert its test to a normal test. `SHOW_KNOWN_BUGS=1` shows why each fails.
- Unit tests must not hit the network or read `.env`; stub `fetch` with `vi.stubGlobal`.

## Layout

```
apps/server/src/
  bootstrap.ts           process entry: connects infra, starts workers, HTTP + Socket.IO
  app.ts                 Express app, global middleware, mounts /api/v1 routers
  config/config.ts       Zod-validated env (loads repo-root .env)
  infrastructure/        mongo, postgres, redis, rabbitmq clients + RabbitMQ topology
  modules/<domain>/      router → controller → service → repository (+ dto/ with Zod schemas)
  workers/               RabbitMQ consumers (raw-log, aggregation, anomaly, rum) + alert interval loop
  events/event-bus.ts    in-process typed EventEmitter (workers → websocket)
  shared/                middleware, http envelope helpers, utils, constants/endpoints.ts
apps/web/                Next.js 16 App Router; app/ (routes) + features/<domain>/ + shared/
packages/sdk             @apexmonitor/sdk (TS)       packages/browser-sdk   @apexmonitor/browser-sdk
packages/python-sdk      apexmonitor-sdk (PyPI)      scripts/               SQL migrations + tooling scripts
docs/                    architecture, reference, guides, operations, ADRs (index: docs/README.md)
```

Full path-by-path map: [`docs/reference/repository-layout.md`](docs/reference/repository-layout.md).

## Backend conventions

- **Tenant rule:** a project ID used for writes or reads must come from the authenticated credential (`req.project.id` set by `validateApiKey` / `requireProjectAccess`), never from the request body or query alone.
- Postgres row-level security backs the tenant rule (ADR-0002): authenticated requests query as `apexmonitor_tenant`. A new table with tenant data needs a `project_id` column and a `tenant_isolation` policy in its migration; `test/integration/rls.int.test.ts` fails otherwise. Background work runs unscoped.
- New HTTP routes: register the path in `shared/constants/endpoints.ts`, wire `requireAuth` + `requireProjectAccess(...)` (or a key middleware) in the router, wrap handlers with `asyncHandler`.
- Validate every input with Zod in `dto/`. Respond with `successBody(res, data)` / `errorBody(res, code, msg)` from `shared/http/api-contract.ts`. Throw known error strings (see `shared/middleware/error-handler.ts`) rather than writing ad-hoc status codes.
- Use path aliases: `@modules/*`, `@shared/*`, `@infrastructure/*`, `@workers/*`, `@events/*`, `@config`.
- SQL: parameterized queries only (`$1`, `$2`). Schema changes go in a new numbered file `scripts/migrations/NNNN_snake_case.sql` (next number, re-runnable: `IF NOT EXISTS` / guarded `DO` blocks). Never edit a migration that has been applied anywhere. Update `docs/architecture/data-model.md`.
- Outbound HTTP to user-supplied URLs (webhooks) must go through `shared/net/webhook.ts#sendWebhook` (SSRF guard).
- Time buckets must be computed in UTC.
- Latency across several `hourly_metrics` rows: never `AVG(avg_ms)` or `MAX(p99_ms)`; use `SQL_AVG_LATENCY_MS` / `sqlLatencyPercentile()` from `shared/utils/latency-sql.ts`.
- RabbitMQ: publish only with `publish()` (awaits broker confirms; failures become 503) and consume only with `consume(queue, prefetch, handler)` from `infrastructure/rabbitmq.ts`. Never use `getChannel()` for publishing or consuming; it survives reconnects only through those two functions.
- Side effects that must follow a database write (notifications, webhooks, messages) go through the transactional outbox: insert the `outbox` row in the same statement/transaction and add a handler in `workers/outbox.relay.ts` (ADR-0006). Never send them straight after the commit.
- When the wire contract changes, update all three SDKs, `scripts/sdk-conformance.mjs`, and `docs/reference/api.md` in the same change.

## Frontend

- Read `apps/web/AGENTS.md` first: Next.js 16 has breaking changes; check `node_modules/next/dist/docs/` before writing Next APIs.
- Feature-sliced: `features/<domain>/{api,hooks,ui,state}`; shared HTTP client is `shared/api/apiClient.ts`, endpoint map `shared/api/endpoints.ts`, route constants `shared/routes/routes.ts`.
- Server state via TanStack Query; client state via Zustand (`features/<domain>/state/*.store.ts`); auth state (`auth.store.ts`) stays in memory only (never persist tokens). The refresh token is an httpOnly cookie; use `refreshAccessToken()` from `shared/api/apiClient.ts`.

## Gotchas

- `.env` lives at the **repo root** (not `apps/server/.env`) and is optional: env vars win, and it's ignored when `NODE_ENV=test`. Template: `.env.example`.
- The server build is an esbuild bundle (`apps/server/build.mjs`): our code is bundled with aliases resolved, `node_modules` stays external. Don't switch back to plain `tsc` output; it leaves `@modules/...` imports unresolved.
- Workers run inside the API process. Several replicas are safe (see `docs/architecture/backend.md#running-several-replicas`); anything that must happen once per cluster needs a lock, and cross-replica notifications go through `eventBus` (Redis-bridged).
- Legacy name "PulseApi"/"pulse" still appears in infra credentials and old text; the product name is ApexMonitor.
- `README.md`, `docs/`, and this file must stay accurate: update them in the same change as the behavior they describe.
