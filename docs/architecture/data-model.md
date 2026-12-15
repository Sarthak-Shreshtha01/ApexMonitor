# Data Model

Source of truth: `scripts/migrations/*.sql` (applied in order, tracked in `schema_migrations`), Mongoose schemas in `apps/server/src/modules/{logs,rum}/*.schema.ts`, Redis key usage across `apps/server/src`, topology in `apps/server/src/infrastructure/rabbitmq.ts`.

## PostgreSQL

```mermaid
erDiagram
    users ||--o{ projects : owns
    users ||--o| subscriptions : has
    users ||--o{ billing_checkouts : starts
    users ||--o| billing_profiles : "billed as"
    users ||--o{ billing_mandates : authorises
    billing_mandates ||--o{ billing_charges : debits
    users ||--o{ invoices : receives
    projects ||--o{ project_members : has
    projects ||--o{ api_keys : has
    projects ||--o{ rum_public_keys : has
    alert_rules ||--o{ alert_events : triggers
    projects ||..o{ hourly_metrics : "project_id (no FK)"
    projects ||..o{ hourly_rum_metrics : "project_id (no FK)"
    projects ||..o{ insights : "project_id (no FK)"
    projects ||..o{ alert_rules : "project_id (no FK)"
```

### Identity and tenancy

| Table | Key columns | Notes |
|---|---|---|
| `users` | `id` PK, `email` unique, `password_hash`, `name`, `company`, `job_title`, `timezone`, `email_verified_at`, `password_changed_at`, `totp_secret_enc`, `totp_enabled_at`, `totp_last_step` | v2 + v4 + v15 + v18. `email_verified_at` is cleared when the email changes; OAuth sign-ups start verified. Refresh tokens issued before `password_changed_at` are refused (and a reset ends every `user_sessions` row). Two-factor: the TOTP secret is AES-256-GCM encrypted with a key derived (HKDF) from `ARGON2_PEPPER`; `totp_last_step` is the last accepted 30-second step, so no code works twice |
| `user_sessions` | `id` PK (`ses_` + 32 hex), `user_id` → users (cascade), `user_agent`, `created_at`, `last_used_at`, `expires_at`, `revoked_at` | v20. One row per sign-in on a device. Refresh tokens carry the id (`sid`) and refreshing needs a live row (not revoked, not expired); each refresh slides `expires_at` 30 days. Revoking sets `revoked_at` and `expires_at = NOW()`. User data, not project data: no `project_id`; a `user_isolation` policy limits scoped queries to `app_user_id()`. Deleted 30 days after ending (`RetentionWorker`) |
| `mfa_recovery_codes` | `id`, `user_id` → users (CASCADE), `code_hash` (SHA-256 of the code without dash, lowercase), `used_at` | v18. 10 single-use codes per user, replaced as a set. User-level, not under row-level security |
| `account_tokens` | `id`, `user_id` → users (CASCADE), `purpose` (`password_reset` / `email_verification`), `token_hash` (SHA-256, unique), `email` (where the link was sent), `expires_at`, `used_at` | v15. Single-use emailed links (reset 60 min, verification 24 h); a new link retires the user's open ones of that purpose; at most one a minute and five an hour per user and purpose. No `project_id`: user-level, not under row-level security |
| `project_invitations` | `id`, `project_id` → projects (CASCADE), `email`, `role`, `token_hash` (SHA-256, unique), `invited_by`, `expires_at` (7 days), `accepted_at`, `accepted_by`, `revoked_at` | v18. One pending invitation per project and address (partial unique index on `lower(email)`). Under row-level security; accepting runs unscoped (the invitee isn't a member yet) |
| `projects` | `id` PK (`proj_…`), `name`, `owner_user_id` → users (RESTRICT), `plan`, `rate_limit_rpm`, `log_retention_days` (90) | `log_retention_days` is written from `LOG_RETENTION_DAYS` (`shared/constants/retention.ts`) and shown on Billing. `plan` and `rate_limit_rpm` are stored defaults only: the API reports (and ingest enforces) the owner's subscription tier and `ingestLimitForTier()` (`RATE_LIMIT_RPM`, ×10 for PRO). `owner_user_id` is the **billing owner**: always an owner member (moving it checks that in the same `UPDATE`, and demoting or removing them is refused until it moves); `PUT /projects/:id/billing-owner` changes it and drops ingest's cached `project_owner:<id>` |
| `project_members` | `project_id` → projects (CASCADE), `user_id`, `role` (`owner`/`developer`, CHECK constraint since v9), unique(project,user) | `user_id` has no FK |
| `subscriptions` | `user_id` PK → users (CASCADE), `plan_tier` (`FREE`/`PRO`), `last_tx_id`, `payment_status`, `current_period_end` | Per user, not per org. PRO is in effect only while `current_period_end > NOW()` (`sqlEffectiveTier` in `shared/rate-limit/ingest-limit.ts`); read it through that, never `plan_tier` alone |
| `billing_checkouts` | `merchant_transaction_id` PK, `user_id` → users (CASCADE), `plan_tier`, `amount_paise`, `status` (`PENDING`/`SUCCESS`/`FAILED`), `gateway_code`, `completed_at` | v5. The payment webhook finds the user here |
| `billing_profiles` | `user_id` PK → users, `legal_name`, `gstin`, `address`, `state_code` | 0017. Copied into each invoice when it is issued |
| `billing_mandates` | `merchant_subscription_id` PK, `user_id`, `setup_order_id` UNIQUE, `amount_paise`, `state` (`SETUP_PENDING`/`ACTIVE`/`PAUSED`/`CANCEL_REQUESTED`/`SETUP_FAILED`/`CANCELLED`/`REVOKED`/`EXPIRED`), `gateway_state`, `redirect_url` | 0017. PhonePe AutoPay mandates; at most one live per user (partial unique index) |
| `billing_charges` | `merchant_order_id` PK, mandate, `user_id`, `kind` (`SETUP`/`RENEWAL`), `amount_paise`, `renews_period_end`, `attempt`, `state` (`PENDING`, `NOTIFY_PENDING`, `NOTIFIED`, `REDEEMING`, `COMPLETED`, `FAILED`), `redeem_after`, `next_check_at`, `gateway_code` | 0017. Each debit. Unique per (mandate, period, attempt). A charge becomes `COMPLETED` once, in the transaction that extends the period and issues the invoice |
| `invoice_counters` | `financial_year` PK, `last_number` | 0017. Row lock makes invoice numbers gapless |
| `invoices` | `id`, `number` UNIQUE, `user_id`, `source_ref` UNIQUE (payment id), `period_start/end`, `seller`/`buyer` JSONB, `taxable/cgst/sgst/igst/total_paise` (CHECK they add up) | 0017. One per payment, never changed after issue. Billing tables are per user (no `project_id`), so they have no tenant policy; billing routes run outside the project tenant scope and filter by the authenticated user |
| `schema_migrations` | `version` PK, `name`, `checksum` (sha256 of the file), `applied_at` | Written by the migration runner |
| `audit_logs` | `actor_user_id`, `project_id`, `action`, `resource_type`, `resource_id`, `metadata` jsonb, `ip_address`, `user_agent` | Written by `shared/services/audit-log.service.ts` |

### Credentials

| Table | Key columns | Notes |
|---|---|---|
| `api_keys` | `project_id`, `key_prefix` (10 chars, display only, not unique), `key_lookup` (HMAC-SHA256 of the key, unique; v6), `key_hash` (argon2id, unique), `label`, `last_used_at`, `revoked_at` | Ingest keys `pk_live_…` (production servers) or `pk_test_…` (development/test, since 2026-12-10) / legacy `proj_…`. Found by `key_lookup`; rows created before v6 are found by prefix and get `key_lookup` on first use |
| `rum_public_keys` | as above + `allowed_origins text[]` | Browser write keys |

### Telemetry aggregates

| Table | Grain (unique key) | Measures |
|---|---|---|
| `hourly_metrics` | project, endpoint, method, hour_bucket (UTC hour) | request_count, error_count (status ≥ 400), satisfied/tolerating/frustrated counts (Apdex T = 500 ms, 4T = 2 s; a request with status ≥ 400 is frustrated whatever its latency; rows written before 2026-12-10 counted only ≥ 500); mergeable latency stats (v7): `latency_sum_ms`, `latency_min_ms`, `latency_max_ms`, `latency_hist` (log-scale histogram, bucket k = (1.1^(k-1), 1.1^k] ms); `server_error_count` (v22, status ≥ 500; NULL for hours aggregated before it, which readers treat as `error_count`; `npm run db:backfill:server-errors` fills them from raw logs); derived `avg_ms` (exact) and `p50/p95/p99_ms` (from the histogram, within ~5%, clamped to min/max). `rps_peak` is unused (always 0) |
| `hourly_rum_metrics` | project, path, device_type, browser_name, country_code, region_code, referrer_source, hour_bucket | page_views, unique_visitors, unique_sessions, avg + sample counts for TTFB/FCP/LCP |
| `slos` (v21) | `project_id`, `name`, `kind` (`availability`/`latency`), `method`, `endpoint` (NULL = all), `target` (NUMERIC(6,3), 0–100 exclusive), `threshold_ms` (latency only, CHECK), `window_days` (7/30), `created_by`, timestamps | Evaluated on read from `hourly_metrics` |
| view `hourly_apdex` | from hourly_metrics | `(satisfied + tolerating/2) / total` |

To read latency across several rows (hours, endpoints), merge, don't average: `SUM(latency_sum_ms) / SUM(request_count)` for the mean and `apex_hist_percentile(apex_hist_sum(latency_hist), q, MIN(latency_min_ms), MAX(latency_max_ms))` for percentiles. `shared/utils/latency-sql.ts` has both as SQL fragments; the SQL functions are defined in `scripts/migrations/0008_latency_histograms.sql`.

### Alerting and insights

| Table | Key columns |
|---|---|
| `alert_rules` | `project_id`, `name`, `condition_type` (`error_rate_high`, `latency_p99_high`, `slo_burn_rate` v23), `endpoint_filter`, `threshold` (% or ms, or burn rate), `window_minutes`, `notify_email` (a confirmed member's address), `notify_webhook`, `notify_slack` (v16, Slack incoming-webhook URL), `is_active`; state (v8): `state` (`ok`/`firing`), `last_value`, `last_evaluated_at`, `last_triggered_at`, `last_resolved_at`, `updated_at`; v23: `slo_id` → slos (CASCADE; set exactly for `slo_burn_rate`, CHECK `alert_rules_slo_condition`), `remediation_url`, `remediation_dry_run` (default TRUE), `remediation_cooldown_minutes` (1–1440, 30), `last_remediated_at` (stamped in the transition statement that queues the remediation) |
| `remediation_runs` (v23) | `project_id`, `alert_rule_id` → alert_rules (SET NULL), `alert_event_id` (UNIQUE: one run per firing), `rule_name`, `url`, `dry_run`, `status` (`dry_run`/`succeeded`/`retrying`/`failed`), `attempts`, `response_status`, `error`, timestamps. Written by the `alert.remediation` outbox handler |
| `alert_events` | `alert_rule_id` → alert_rules (CASCADE), `project_id`, `kind` (`triggered`/`resolved`, v8), `message`, `value`, `metadata`, `triggered_at` (time of the event) |
| `outbox` | `topic` (`alert.realtime`, `alert.webhook`, `alert.slack`, `alert.email`; `email.send` with `project_id` NULL), `project_id` → projects (CASCADE, nullable), `payload` JSONB, `available_at`, `locked_until` (lease), `attempts`, `last_error`, `delivered_at`, `failed_at`; v12. Partial index on due rows. Delivered rows deleted after 7 days; failed rows kept (ADR-0006) |
| `insights` | `project_id`, `endpoint`, `severity`, `type` (`latency_spike`, …), `message`, `metadata`, `is_read` |

## MongoDB

| Collection | Model | Fields | Indexes / TTL |
|---|---|---|---|
| `api_logs` | `ApiLog` (`modules/logs/logs.schema.ts`) | reqId (unique), projectId, method, endpoint, statusCode, latencyMs, ip (hashed), userAgent, region (ISO country from GeoIP of the reported client IP, looked up before hashing; `XX` when unknown), timestamp, sdkVersion, tags | (projectId, timestamp), (projectId, endpoint, timestamp), (projectId, statusCode, timestamp), `logs_summary_covering` (projectId, timestamp, statusCode, method, latencyMs: the Logs page summary reads only this index); **TTL `LOG_RETENTION_DAYS` (90 days)** on timestamp |
| `rum_raw_events` | `RumRawEvent` (`modules/rum/rum.schema.ts`) | eventId (unique), projectId, type, path, referrerSource, sessionHash, visitorHash, ttfb/fcp/lcpMs, browserName, osName, deviceType, countryCode, regionCode, timestamp, sdkVersion, ingestedAt | (projectId, timestamp), (projectId, path, timestamp); **TTL `RUM_RAW_EVENT_RETENTION_DAYS` (7 days)** on ingestedAt. Postgres aggregates, insights and alert events are pruned by `RetentionWorker` (see [Retention summary](#retention-summary)) |

## Redis keys

| Pattern | Type | TTL | Writer → Reader |
|---|---|---|---|
| `oauth:login_code:<sha256(code)>` | JSON `{accessToken, refreshToken, userId}`; read once with `GETDEL` | 60 s | auth.service (OAuth callback → exchange) |
| `mfa:setup:<userId>` | sealed (encrypted) TOTP secret waiting for its first code | 15 min | mfa.service (setup → enable) |
| `mfa:challenge:<sha256(mfaToken)>` | JSON `{userId, attempts}`; deleted on success or the 5th wrong code | 5 min | mfa.service (password/OAuth sign-in → `/login/2fa`) |
| `api_key:cache:<sha256(key)>` | JSON `{projectId}` | 300 s | auth/key-cache |
| `api_key:ref:<keyId>` | sha256 of the key (lets revoke find the cache entry) | 300 s | auth/key-cache |
| `api_key:revoked:<keyId>` | `1` tombstone; blocks re-caching after revoke | 600 s | auth/key-cache |
| `rum_key:cache:<sha256(key)>` | JSON `{projectId, allowedOrigins}` | 300 s | auth/key-cache |
| `rum_key:ref:<keyId>`, `rum_key:revoked:<keyId>` | as for API keys | 300 / 600 s | auth/key-cache |
| `project_owner:<projectId>` | string | 3600 s | ingest.service |
| `tier:<userId>` | string (effective tier) | 3600 s, or until the paid period ends if sooner | ingest.service; deleted by billing webhook |
| `alerts:evaluation-pass` | instance id of the replica running this minute's alert pass | 55 s | AlertWorker |
| pub/sub `apexmonitor:events` | JSON `{origin, event, payload}` relayed between replicas | n/a | events/event-bus |
| `rate:ingest:<projectId>:<minute index>` | events counted in that minute (sliding window uses this + the previous minute) | 120 s | shared/rate-limit/sliding-window |
| `rate:rum:<projectId>:<minute index>` | same, for RUM events | 120 s | shared/rate-limit/sliding-window |
| `rate:auth:<endpoint>:ip:<ip>:<minute index>` / `rate:auth:<endpoint>:email:<sha256(email)[:32]>:<minute index>` | attempts on login, register, forgot/reset password and verify (`AUTH_RATE_LIMIT_RPM` per email, 5× per IP) | 120 s | shared/middleware/auth-rate-limit |
| `ingest:idempotency:<projectId>:<key>` | JSON | 300 s | ingest.service |
| `rum:idempotency:<projectId>:<key>` | string (batchId) | 300 s | rum.service |
| `live:<projectId>:t:<bucket>` | hash `requests`, `errors`, `latency_ms` (sum) for one 5-second bucket (`bucket` = epoch s / 5) | 315 s | ingest.service → websocket (`shared/live/live-window.ts`) |
| `live:<projectId>:er:<bucket>` / `:ee:` / `:el:` | sorted sets by `METHOD /endpoint`: requests, errors, latency sum | 315 s | same; top endpoints over the last 12 buckets |
| `anomaly:hist:<projectId>:<method>:<endpoint>:<minute>` | hash (latency bucket → count) | 35 min | anomaly.worker: one per endpoint per UTC minute (minute = epoch ms / 60000) |
| `anomaly:cooldown:<projectId>:<method>:<endpoint>` | string | 300 s | anomaly.worker: set when an insight is created |
| `rum:hll:<projectId>:<path>:<device>:<browser>:<country>:<region>:<referrer>:<hour>:visitors` / `:sessions` | HyperLogLog | 8 days | rum.worker: distinct visitors/sessions per `hourly_rum_metrics` row (page views only) |
| `rum:hll:project:<projectId>:<hour>:visitors` / `:sessions` | HyperLogLog | 8 days | rum.worker; rum.repository merges a timeframe's hours (`PFCOUNT` over several keys) for the Web Analytics totals, so a visitor counts once per window. Windows over 8 days, or an evicted key, fall back to the row sums |
| `metrics:<projectId>:<view>:…` | JSON | short | metrics.service (query cache) |
| `logs:<projectId>:summary:<hash>` | JSON `{total, errors, avgLatency}` of a Logs query (a `to` in the current 10 s, or none, counts as now) | 10 s | logs.repository; identical concurrent reads also share one in-process scan |
| `analysis:<projectId>:<hash>` / `…:ai` | JSON analysis of a window / its AI summary | 60 s / 15 min | analysis.controller |

Redis is started with `maxmemory 256mb` and `allkeys-lru` in compose, so **any** key, including rate limits and idempotency locks, can be evicted under memory pressure.

## RabbitMQ topology

| Exchange | Type | Durable |
|---|---|---|
| `logs.exchange` | direct | yes |
| `dlq.exchange` | direct | yes |
| `ws.fanout` | fanout | no (declared, unused) |

| Queue | Bound to (routing key) | DLQ | Message TTL |
|---|---|---|---|
| `raw_log_queue` | logs.exchange (`log.ingest`) | `raw_log_dlq` | 24 h |
| `aggregation_queue` | logs.exchange (`log.ingest`) | `aggregation_dlq` | 24 h |
| `anomaly_queue` | logs.exchange (`log.ingest`) | `anomaly_dlq` | 24 h |
| `rum_queue` | logs.exchange (`rum.ingest`) | `rum_dlq` | 24 h |

Each `<name>_dlq` queue is bound to `dlq.exchange` with routing key `<name>_dlq`. A message lands there when a worker rejects it (`nack` without requeue) or when it sits in its worker queue for more than 24 h. Nothing consumes the DLQs; their depth is reported by `/ready` and `/metrics/system`. Replay is manual (see `docs/operations/runbooks.md`).

### Message shapes

- `log.ingest`: JSON array of normalised logs `{reqId, projectId, method, endpoint, statusCode, latencyMs, ip, userAgent, region, timestamp, sdkVersion, tags}`; headers `projectId`, `sdkVersion`, `idempotencyKey`; `messageId = correlationId = batchId`.
- `rum.ingest`: `{batchId, projectId, events: RumEnrichedEvent[], receivedAt}`.

Neither message carries a schema version.

## Retention summary

| Data | Retention | Mechanism |
|---|---|---|
| Raw request logs | 90 days | Mongo TTL index (not per plan) |
| Raw RUM events | 7 days | Mongo TTL index |
| Hourly aggregates (`hourly_metrics`, `hourly_rum_metrics`) | 400 days | `RetentionWorker`, hourly, by `hour_bucket` |
| Insights | 90 days (as long as the logs they point at) | `RetentionWorker`, by `created_at` |
| Alert events, remediation runs | 400 days | `RetentionWorker`, by `triggered_at` / `created_at` |
| Ended sessions (`user_sessions`) | 30 days after expiry or sign-out | `RetentionWorker`, by `expires_at` |
| Audit logs, invoices | kept | none (invoices are kept as tax law requires) |

The day counts are constants in `shared/constants/retention.ts`. `RetentionWorker` (`workers/retention.worker.ts`) runs once an hour on one replica (Redis lock `retention:tick`) and deletes in batches of 5,000 using the time-only indexes from migration 0019.

## Row-level security (v13)

Role `apexmonitor_tenant` (NOLOGIN) and functions `app_project_ids()` / `app_user_id()` (from the transaction-local settings `app.project_ids` / `app.user_id`). Policy `tenant_isolation` on `api_keys`, `rum_public_keys`, `hourly_metrics`, `hourly_rum_metrics`, `alert_rules`, `alert_events`, `remediation_runs`, `slos`, `insights`, `outbox`, `project_invitations` (`project_id` in the caller's projects), `projects` (also the owner), `project_members` (also your own rows; inserts only into your or your owned projects) and `audit_logs` (also your own actions). View `hourly_apdex` has `security_invoker = true`. Details: [backend.md](backend.md#row-level-security).
