# Data Flows

Sequence-level view of every major flow. Paths are under `apps/server/src/` unless noted.

## 1. Server log ingest

```mermaid
sequenceDiagram
    autonumber
    participant SDK as Server SDK
    participant API as POST /api/v1/ingest
    participant R as Redis
    participant PG as Postgres
    participant MQ as RabbitMQ (logs.exchange)
    SDK->>API: batch ≤500 logs, x-api-key, [x-idempotency-key]
    API->>API: projectId := key's project (body projectId must match, else 403)
    API->>R: api_key:cache:<sha256(key)>  (miss → PG lookup by HMAC of the key + argon2 verify)
    API->>R: ingest:idempotency:<project>:<key> SET NX (5 min)
    API->>R: project_owner:<project>, tier:<owner> (miss → PG)
    API->>R: rate limit: Lua on rate:ingest:<project>:<minute> (events, sliding 60 s window)
    API->>API: normalise endpoint (/123 → /:id), hash IP (HMAC ip:project:day)
    API->>MQ: publish routing key log.ingest (persistent)
    API->>R: INCRBY live:<project>:requests|errors|latency_total, ZINCRBY endpoints
    API-->>SDK: 202 {status:"queued", received, batchId} (only after the broker confirms; else 503 + Retry-After)
```

Code: `modules/ingest/ingest.controller.ts`, `ingest.service.ts`, `dto/ingest-batch.dto.ts`.

Fan-out after publish (`log.ingest` is bound to three queues):

```mermaid
flowchart LR
    MQ[[logs.exchange<br/>log.ingest]] --> Q1[raw_log_queue] --> W1[RawLogWorker] --> M[(Mongo api_logs<br/>TTL 90d)]
    MQ --> Q2[aggregation_queue] --> W2[AggregationWorker] --> P[(PG hourly_metrics)]
    MQ --> Q3[anomaly_queue] --> W3[AnomalyWorker] --> B[(Redis anomaly:hist:*)]
    W3 -- z>3 --> I[(PG insights)]
    W2 & W3 --> EB((EventBus))
    Q1 & Q2 & Q3 -. nack .-> DLQ[[*_dlq via dlq.exchange]]
```

The project is always the one bound to the API key; a body `projectId` that differs is rejected with 403. The rate limit counts events (a 500-log batch costs 500) over a sliding 60 s window; an over-limit batch gets `429` with `Retry-After` and uses no budget.

## 2. Browser RUM ingest

```mermaid
sequenceDiagram
    autonumber
    participant B as Browser SDK
    participant API as POST /api/v1/rum
    participant R as Redis
    participant MQ as RabbitMQ
    participant W as RumWorker
    B->>API: events ≤200, x-rum-key, Origin
    API->>R: rum_key:cache:<sha256(key)> / PG rum_public_keys; origin allow-list checked on every request
    API->>R: INCR rate:rum:<project>:<minute>
    API->>R: rum:idempotency:<project>:<key> SET NX
    API->>API: drop events >24h old or >5 min in future
    API->>API: enrich: browser/os/device from UA, path + referrer normalised,<br/>visitor/session HMAC hashes (daily salt), geo from headers
    API->>MQ: publish rum.ingest {batchId, projectId, events, receivedAt}
    API-->>B: 202
    MQ->>W: rum_queue
    W->>W: insert Mongo rum_raw_events (TTL 7d)
    W->>W: group by project/path/device/browser/country/region/referrer/hour
    W->>R: PFADD rum:hll:* (unique visitors/sessions)
    W->>W: upsert PG hourly_rum_metrics
```

Code: `modules/rum/*`, `workers/rum.worker.ts`. `@apexmonitor/browser-sdk` sends this schema; its tests validate batches against the server's Zod schema.

## 3. Dashboard queries

```mermaid
sequenceDiagram
    participant UI as Web (TanStack Query)
    participant API as API
    participant R as Redis
    participant DB as PG / Mongo
    UI->>API: GET /api/v1/metrics/overview?projectId&timeframe  (Bearer JWT)
    API->>API: requireAuth → requireProjectAccess (membership check)
    API->>R: metrics:<project>:overview:<timeframe> (cache)
    alt miss
        API->>DB: aggregate query
        API->>R: set cache
    end
    API-->>UI: {data, meta}
```

| Data | Store | Module |
|---|---|---|
| Metrics overview / latency / operations | PG `hourly_metrics` (+ Redis cache) | `metrics` |
| RUM overview / series / paths / devices / geo / referrers | PG `hourly_rum_metrics` | `rum` |
| Logs | Mongo `api_logs` | `logs` |
| Request details (`/requests/:id`) | Mongo `api_logs` | `traces` |
| Insights | PG `insights` | `insights` |

## 4. Live traffic (WebSocket)

```mermaid
sequenceDiagram
    participant UI as Web (socket.io-client)
    participant WS as WebSocketService
    participant R as Redis
    UI->>WS: connect, emit join {projectId, token}
    WS->>WS: verify JWT, check membership
    WS-->>UI: join:ok
    loop every 2s per active room
        WS->>R: GET live:<p>:requests|errors|latency_total, ZREVRANGE live:<p>:endpoints
        WS-->>UI: pulse:live {rps, errorRate, avgLatency, topEndpoints, latestInsight}
    end
```

## 5. Alert evaluation

Rules are managed through `/api/v1/alerts/rules` (see [api.md](../reference/api.md#alerts)) and evaluated by `workers/alert.worker.ts` once a minute.

```mermaid
sequenceDiagram
    participant T as setInterval 60s
    participant AW as AlertWorker
    participant M as Mongo api_logs
    participant PG as Postgres
    participant R as OutboxRelay (any replica)
    participant H as Webhook URL
    T->>AW: tick (skipped if the previous pass is still running)
    AW->>PG: SELECT * FROM alert_rules WHERE is_active
    loop each rule
        AW->>M: count, errors, $percentile p99 for the last window_minutes
        AW->>PG: UPDATE last_value, last_evaluated_at
        Note over AW: no requests in the window: keep the state, notify nothing (silence is often the outage)
        alt breached and state = ok
            AW->>PG: one statement: UPDATE state = firing WHERE state = ok + INSERT alert_events(triggered) + INSERT outbox rows
        else healthy and state = firing
            AW->>PG: one statement: UPDATE state = ok WHERE state = firing + INSERT alert_events(resolved) + INSERT outbox rows
        end
    end
    AW->>R: wake (same process; others poll every 2 s)
    R->>PG: claim due rows (FOR UPDATE SKIP LOCKED, 60 s lease)
    R->>R: alert.realtime → eventBus.emit('alert.triggered')
    R->>H: alert.webhook → POST {eventId, text, status, rule, value} + X-ApexMonitor-Event-Id
    R->>PG: delivered, or retry later with backoff
```

- Only transitions notify. A rule that stays breached is not re-sent every minute; it notifies again only after it has resolved.
- The transition, its event row and its notifications (outbox rows) are one SQL statement that changes the rule only if it is still in the old state, so two evaluators (or replicas) can't both notify, and a crash can't commit the state change without its notifications (ADR-0006).
- Notifications are delivered by the outbox relay at least once: a failed webhook is retried after 30 s, 1 min, 2 min … (capped at 1 h), 10 attempts in about 3 hours, then kept as failed with its last error. Receivers dedupe by `eventId` / `X-ApexMonitor-Event-Id`.
- No traffic in the window changes nothing: an `ok` rule stays `ok` and a firing rule stays firing (traffic stopping is often the outage itself).
- Editing a rule's condition, threshold, window or endpoint, or disabling it, resets it to `ok`.
- `eventBus.emit('alert.triggered')` (severity `critical` or `info`) updates live dashboards.
- Webhooks go through the SSRF guard in `shared/net/webhook.ts` (https only, public addresses only, no redirects, 5 s timeout). A URL the guard refuses fails its row at once, without retries.
- Email (`alert.email`, through the mailer) and Slack (`alert.slack`, `{text}` through the SSRF guard) are queued in the same statement as the webhook. Email only goes to a confirmed member of the project, checked when the alert fires.

## 6. Authentication

**Email/password**

1. `POST /api/v1/auth/register` or `POST /api/v1/auth/login`, which validates and hashes/verifies with argon2.
2. Server records a session (`user_sessions`, after the second factor when that is on) and issues an access JWT (15 min, `tokenType: access`) and a refresh JWT (30 days, `tokenType: refresh`), both carrying the session id (`sid`), signed with separate keys (see `shared/auth/tokens.ts`). Every verifier checks `tokenType`, so a refresh token is rejected by `requireAuth` and the websocket join. It returns the access token in the body and sets the refresh token only as an httpOnly `refresh_token` cookie, never in a body (KI-42).
3. Web keeps the access token in memory (`auth.store.ts`), never in storage, and sends `Authorization: Bearer`; the refresh token stays in the httpOnly cookie.
4. On 401 the web client calls `POST /api/v1/auth/refresh` (cookie only, with `X-Requested-With`), queues concurrent requests, and replays them.

**OAuth (Google/GitHub)**

1. `GET /api/v1/auth/oauth/:provider/start?mode=login|register` redirects to the provider.
2. The provider calls back `GET /api/v1/auth/oauth/:provider/callback`. The server verifies the signed `state`, exchanges the provider code, and upserts the user.
3. The server stores the new token pair in Redis under a random single-use code (`oauth:login_code:<sha256(code)>`, 60 s) and redirects to `${FRONTEND_URL}/oauth/callback?code=…&provider=…`. Tokens never appear in a URL.
4. The web callback page calls `POST /api/v1/auth/oauth/exchange {code}`, which returns the tokens once (Redis `GETDEL`) and sets the refresh cookie. A reused or expired code gets 401 and the page sends the user back to `/login`.

## 7. Key issuance

1. Owner calls `POST /api/v1/keys` (RUM: `POST /api/v1/keys/rum`; the old `/auth/keys`, `/auth/rum-keys` are deprecated aliases) with `projectId`.
2. Server generates `proj_<base64url(32 bytes)>`, stores `key_prefix` (first 10 chars) + argon2id(key + `ARGON2_PEPPER`), and returns the raw key once.
3. Validation: prefix lookup → argon2 verify → cache project id in Redis 5 min.

## 8. Billing (PhonePe)

1. `POST /api/v1/billing/checkout` (JWT) creates a random `merchantTransactionId`, records it in `billing_checkouts` (user, plan, amount, `PENDING`), builds a PhonePe pay request (₹2,999) signed with the salt key, and returns the redirect URL. PhonePe gets an opaque `merchantUserId` (hash of the user id), never the user id itself.
2. PhonePe calls `POST /api/v1/billing/webhook/phonepe` with a base64 payload + `X-VERIFY`. On a valid signature and `PAYMENT_SUCCESS`, one SQL statement marks the checkout `SUCCESS` (only if it is still `PENDING` and the paid amount matches) and upserts `subscriptions` → `PRO` for the user stored on that checkout, with `current_period_end` 30 days after the current period's end (or after now, if none is running). There is no downgrade job: wherever the plan is read, PRO counts only while that date is in the future. Then `tier:<userId>` is deleted from Redis. Replays and unknown or wrong-amount transactions change nothing and still get 200. Failure codes mark the checkout `FAILED`; `PAYMENT_PENDING` is ignored.
3. The ingest rate limit for projects owned by that user becomes 600k per window.
