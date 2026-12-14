# Backend Architecture (`apps/server`)

## Boot sequence

`src/bootstrap.ts`:

1. `config/config.ts` loads `<repo-root>/.env` if present (not in tests) and validates the environment with Zod. The process exits on invalid or missing values.
2. Connects MongoDB, PostgreSQL, Redis, RabbitMQ in parallel. RabbitMQ connect also asserts the exchange/queue topology (`infrastructure/rabbitmq.ts`).
3. Starts consumers: `RawLogWorker`, `AggregationWorker`, `AnomalyWorker`, `RumWorker`; starts the `AlertWorker` and `RetentionWorker` interval loops (not awaited).
4. Builds the Express app (`createApp()` in `app.ts`), wraps it in `http.createServer`, attaches `WebSocketService`.
5. Listens on `PORT` (default 3000). SIGTERM closes the HTTP server only.

## HTTP middleware chain

Order in `src/app.ts`:

```
helmet → cors(CORS_ORIGINS, credentials) → compression → express.json({limit:'2mb'})
→ pino-http (credentials redacted) → request-id (x-request-id in/out)
→ /health, /ready, /metrics/system           (PlatformController)
→ /api/v1/<module> routers                   (per-route auth middleware)
→ notFoundHandler → errorHandler
```

Per-route middleware (from routers):

| Middleware | File | Purpose |
|---|---|---|
| `requireAuth` | `shared/middleware/require-auth.ts` | Verifies `Authorization: Bearer <JWT>`; sets `req.user` |
| `requireProjectAccess({source,key,requireOwner})` | `shared/middleware/require-project-access.ts` | Reads projectId from params/query/body; checks membership; sets `req.project` |
| `validateApiKey` | `modules/auth/middleware/auth.middleware.ts` | `x-api-key` → project id (Redis cache → PG prefix lookup → argon2 verify) |
| `validateRumWriteKey` | same | `x-rum-key` + `Origin` allow-list → project id |
| `asyncHandler` | `shared/middleware/async-handler.ts` | Forwards async errors to `errorHandler` |

## Module pattern

Each domain in `src/modules/<domain>/`:

```
<domain>.router.ts       route table + middleware composition
<domain>.controller.ts   parse/validate (Zod DTO), call service, shape response
<domain>.service.ts      business logic, orchestration, caching
<domain>.repository.ts   SQL / Mongo queries only
<domain>.schema.ts       Mongoose model (logs, rum only)
dto/*.dto.ts             Zod schemas + inferred types
index.ts                 barrel export (router)
```

| Module | Routes | Stores used |
|---|---|---|
| `auth` | login (+ two-factor step), refresh, logout, OAuth start/callback, two-factor settings (`mfa.*`), key + RUM key issuance | PG, Redis |
| `users` | register, login, logout, me, project members | PG |
| `projects` | list/create own projects, members, invitations (owner side) | PG |
| `invitations` | check and accept an emailed invitation (invitee side; runs unscoped) | PG |
| `keys` | list, stats, create, revoke API keys | PG |
| `ingest` | `POST /ingest` | Redis, PG (owner/tier), RabbitMQ |
| `rum` | `POST /rum` + 6 analytics queries | Redis, RabbitMQ, PG |
| `metrics` | overview, latency, operations | PG, Redis (query cache `metrics:*`) |
| `logs` | list raw logs | Mongo |
| `traces` | list + detail (backed by raw logs) | Mongo |
| `insights` | recent anomaly insights | PG |
| `billing` | PhonePe one-off checkout, AutoPay mandates (`autopay.service.ts`), GST invoices (`billing.repository.ts#applyPayment`), webhooks; `BillingWorker` (every 5 min, Redis lock) runs renewals and status checks | PG, Redis, PhonePe |
| `alerts` | repository only, used by `AlertWorker` (no routes) | PG |
| `websocket` | Socket.IO service (not an Express router) | Redis |

Full route list: [../reference/api.md](../reference/api.md).

### Response contract

`shared/http/api-contract.ts`:

```json
// success
{ "data": { }, "meta": { "requestId": "…", "timestamp": "ISO-8601" } }
// error
{ "error": "FORBIDDEN", "message": "…", "requestId": "…", "details": { } }
```

`shared/middleware/error-handler.ts` maps `ZodError` → 400 `VALIDATION_ERROR`, a fixed set of thrown error strings (`EMAIL_IN_USE`, `INVALID_CREDENTIALS`, `PROJECT_ACCESS_DENIED`, `RATE_LIMITED`, …) to statuses, and everything else to 500 `INTERNAL_ERROR`.

## Workers

Workers register through `consume(queue, prefetch, handler)` in `infrastructure/rabbitmq.ts`; each gets its own channel and prefetch. They `ack` on success and `nack(requeue=false)` on failure, which dead-letters to `<queue>_dlq`.

Publishing (`publish()`) uses a separate confirm channel and resolves only when the broker confirms the message. It rejects with `BrokerUnavailableError` (mapped to `503` + `Retry-After: 5`) when the broker is disconnected, doesn't confirm within 5 s, or the channel's write buffer is full. If the connection or any channel closes, everything is rebuilt with exponential backoff (1 s → 30 s, jittered): topology, publisher and every registered consumer.

| Worker | Queue | Prefetch | Does |
|---|---|---|---|
| `RawLogWorker` | `raw_log_queue` | 200 | `insertMany` normalised logs into Mongo `api_logs` (unordered; duplicates acked) |
| `AggregationWorker` | `aggregation_queue` | 100 | Groups by project/endpoint/method/hour, computes stats, upserts `hourly_metrics`, emits `aggregation.completed` |
| `AnomalyWorker` | `anomaly_queue` | 50 | Counts each request into a per-minute latency histogram for its method + endpoint (by the request's timestamp, so batching doesn't matter). For recent minutes: p99 vs the p99s of up to 30 earlier minutes (≥5 minutes with ≥3 requests each); a spike (z > 3, ≥1.5× and ≥50 ms above normal) → `insights` row + `anomaly.detected`, then a 5-minute cooldown per endpoint. Tuning: `ANOMALY` in `shared/utils/anomaly.utils.ts` |
| `RumWorker` | `rum_queue` | 150 | Writes `rum_raw_events` (Mongo, 7-day TTL), aggregates into `hourly_rum_metrics`, HyperLogLog for uniques |
| `RetentionWorker` | n/a (interval 1 h) | n/a | One replica per hour (Redis lock `retention:tick`); deletes `hourly_metrics`/`hourly_rum_metrics` and `alert_events` older than 400 days, `insights` older than 90 and ended `user_sessions` after 30, in batches of 5,000 ([data-model.md](data-model.md#retention-summary)) |
| `AlertWorker` | n/a (interval 60 s) | n/a | One replica per minute (Redis lock `alerts:evaluation-pass`); evaluates active `alert_rules` over raw logs; a transition records the event and queues its notifications in `outbox` in the same statement |
| `OutboxRelay` | n/a (poll 2 s, woken after a transition) | 50 per claim | Every replica. Claims due `outbox` rows (`FOR UPDATE SKIP LOCKED`, 60 s lease), delivers them (`alert.realtime` → `alert.triggered` event, `alert.webhook` and `alert.slack` → `sendWebhook`, `alert.email` and `email.send` → mailer), retries failures with backoff, deletes delivered rows after 7 days. See [Transactional outbox](#transactional-outbox) |

## Event bus

`src/events/event-bus.ts`: typed `EventEmitter` singleton. Listeners in the emitting process run synchronously; with the bridge (started in `bootstrap.ts`) every emit is also published on the Redis channel `apexmonitor:events` and re-emitted by every other replica. A replica ignores its own messages, and relayed events are never published again.

| Event | Emitted by | Consumed by |
|---|---|---|
| `aggregation.completed` | AggregationWorker | MetricsService (clears cached overview data) |
| `anomaly.detected` | AnomalyWorker | WebSocketService (`latestInsights`) |
| `alert.triggered` | OutboxRelay (`alert.realtime` rows) | (nothing yet) |

## Transactional outbox

ADR-0006. A side effect that must follow a database write is stored in `outbox` by the same statement or transaction as the write, then delivered by `OutboxRelay` (`workers/outbox.relay.ts`, store in `shared/outbox/outbox.ts`). Today that is the alert notifications.

- **Delivery is at least once.** A row is marked delivered after its handler succeeds, so a crash between the two repeats it. Payloads carry an event id for deduplication.
- **One row per effect** (`alert.realtime`, `alert.webhook`), so retrying a webhook never repeats the realtime event.
- **Claiming:** `UPDATE … WHERE id IN (SELECT … FOR UPDATE SKIP LOCKED) RETURNING` sets `locked_until = now + 60 s` and counts the attempt. Two replicas never deliver the same row at once; a replica that dies loses its lease and another one picks the row up.
- **Retries:** `available_at` moves 30 s × 2^(attempt−1) ahead, capped at 1 h; after 10 attempts, or a `PermanentDeliveryError` (unknown topic, a webhook URL the SSRF guard refuses), the row gets `failed_at` and keeps `last_error`.
- **Adding a topic:** insert the row in the writing transaction, add a handler to `defaultOutboxHandlers`. To publish to RabbitMQ from the outbox, the handler calls `publish()`.
- **Inspecting:** `SELECT topic, attempts, last_error, failed_at FROM outbox WHERE delivered_at IS NULL ORDER BY id DESC LIMIT 50;`

## Row-level security

ADR-0002 item 6, migration 0013. Defence in depth behind `requireProjectAccess`.

- **Scope.** `requireAuth` looks up the user's projects (`project_members`) and runs the rest of the request in a tenant scope (`shared/tenancy/tenant-scope.ts`, `AsyncLocalStorage`). `validateApiKey` / `validateRumWriteKey` scope the request to the key's project.
- **Queries.** Inside a scope, `getPg()` returns a facade: each statement runs in a transaction that starts with `SET LOCAL ROLE apexmonitor_tenant` and `set_config('app.user_id' / 'app.project_ids', …, true)`. On a checked-out client, `BEGIN` does the same and statements outside a transaction get their own. Settings and role end with the transaction, so pooled connections come back clean.
- **Policies.** `project_id = ANY (app_project_ids())` on `api_keys`, `rum_public_keys`, `hourly_metrics`, `hourly_rum_metrics`, `alert_rules`, `alert_events`, `insights`, `outbox` and `project_invitations`. `projects` also allows the owner (so creating a project works before its membership row exists), `project_members` your own memberships, and `audit_logs` your own actions. The `hourly_apdex` view runs with `security_invoker`.
- **Not scoped:** workers, the outbox relay, migrations, Socket.IO handshakes and unauthenticated routes. They use the connecting role, which owns the tables (RLS is enabled, not forced).
- **Activation.** At start-up the server checks that the role and policies exist and that it may `SET ROLE` to it (a superuser always can; migration 0013 grants the role to the migrating user). If not (for example a managed database where the migration user can't create roles), it logs a warning and runs with app-level checks only.
- **Adding a tenant table:** give it a `project_id` and add it to the policy loop in a new migration. `test/integration/rls.int.test.ts` finds every table with a `project_id` column and fails if one has no policy, or if a tenant can read, update, delete or insert another tenant's rows in it.
- **Cost:** two extra round trips per statement in a request (`BEGIN …` and `COMMIT`), plus one membership query per authenticated request.

## Running several replicas

Several API processes can run against the same Postgres, Mongo, Redis and RabbitMQ:

- Queue consumers compete: each message goes to one replica.
- Alert evaluation runs on one replica per minute (`SET alerts:evaluation-pass NX PX 55000`); a crashed replica's lock just expires. Rule transitions are conditional SQL updates, so even overlapping passes can't notify twice.
- Events cross replicas through the Redis bridge above, so websocket clients on any replica see every insight.
- Socket.IO runs **without** a Redis adapter on purpose. Each replica broadcasts the live counters (shared in Redis) to its own clients every 2 s; an adapter would deliver every broadcast N times. Clients connect with `transports: ['websocket']`, so no sticky sessions are needed.
- Migrations take a Postgres advisory lock, rate limits, idempotency keys and the key cache live in Redis.

## Realtime (Socket.IO)

`modules/websocket/websocket.service.ts`:

- Client emits `join` with `{ projectId, token }`; server verifies JWT and project membership, then `socket.join(projectId)`; replies `join:ok` or `join:error`.
- Every 2 s, for each active room: reads `live:<projectId>:requests|errors|latency_total|endpoints` from Redis, computes RPS / error rate / avg latency / top endpoints, merges latest anomaly insight, emits `pulse:live`.
- Live counters are written by `IngestService` with 5–8 s TTLs.

## Platform endpoints

`shared/http/platform-controller.ts` + `shared/services/platform-health.service.ts`:

| Path | Purpose |
|---|---|
| `GET /health` | Liveness snapshot |
| `GET /ready` | Pings Mongo, PG, Redis, RabbitMQ; checks queues |
| `GET /metrics/system` | Uptime, memory, dependency flags, queue message/consumer counts (unauthenticated) |

## Path aliases

Defined in `apps/server/tsconfig.json`: `@modules/*`, `@shared/*`, `@infrastructure/*`, `@workers/*`, `@events/*`, `@config`. Resolved by `tsx` in development and by esbuild in the production build (`apps/server/build.mjs` bundles `src/bootstrap.ts` into `dist/bootstrap.js`, leaving `node_modules` external).

## Testing seams (current limits)

Infrastructure clients are module-level singletons (`getPg()`, `getRedis()`, `getChannel()`), and services are created with `new` inside controllers and middleware. Unit-testing a service means mocking modules. Plan Phase 2 introduces composition roots and constructor injection.

## Shutdown

On SIGTERM or SIGINT (`bootstrap.ts`, steps in `shared/lifecycle.ts`), within `SHUTDOWN_TIMEOUT_MS`:

1. `/ready` starts answering 503 and every response carries `Connection: close`, so load balancers and keep-alive clients move to other instances.
2. WebSocket clients are disconnected; the HTTP server stops accepting connections and waits for in-flight requests (stragglers are cut off after 10 s).
3. The alert loop stops and its current pass finishes; the outbox relay stops after its current batch (undelivered rows stay in `outbox` for the next replica or start).
4. Queue consumers are cancelled and messages already being handled are allowed to finish (`stopConsuming`). Prefetched but unhandled messages return to the queue.
5. RabbitMQ, MongoDB, PostgreSQL and Redis connections are closed.

Exit code 0 if every step finished in time, 1 otherwise. Batches that got a 202 stay in their durable queue and are processed after the next start.
