# Runbooks

Concise responses to known failure modes. Each entry: **symptoms → check → act → follow-up**. Add a runbook after every incident that didn't have one.

Useful endpoints: `GET /ready` (dependency status), `GET /metrics/system` (queue depths, consumers). RabbitMQ UI: port 15672.

---

## Deploying a release with database migrations

- **Act:** run `node dist/migrate.js` once (e.g. `docker run --rm --env-file … apexmonitor-server node dist/migrate.js`), then roll out the new API image. With `NODE_ENV=production` the API refuses to start while migrations are pending and lists them.
- **Check:** `node dist/migrate.js status` lists every file as `applied` (exit code 0). `MODIFIED` means a file was edited after it was applied; ship a new migration instead.
- **Rolling restarts:** send SIGTERM and allow up to `SHUTDOWN_TIMEOUT_MS` (default 25 s); the process drains requests and queue consumers before exiting. `[shutdown] ✔ …` lines show each step.
- **If a migration fails:** that file is rolled back, earlier ones stay applied. Fix forward with a new file; the runner resumes from the failed one.

## Ingest returns 202 but dashboards show no new data

- **Check:** `/metrics/system` queue counts. Are `raw_log_queue` / `aggregation_queue` growing? Are consumers 0?
- **Check:** server logs for `[AggregationWorker] Processing failed` / `[RawLogWorker]`.
- **Act:** consumers 0 → check the logs for `[RabbitMQ] Reconnect failed` (the server is still trying) and `/ready`. Errors → inspect the failing message shape.
- **Check:** `*_dlq` counts in `/metrics/system`. Rejected messages are kept there; see *Messages piling up in a dead-letter queue*.

## RabbitMQ restarted or unreachable

- **Symptoms:** ingest and RUM return `503 SERVICE_UNAVAILABLE` with `Retry-After: 5`; `/ready` is 503; logs show `[RabbitMQ] Lost connection … reconnecting` and `Reconnect failed` lines.
- **Act:** bring RabbitMQ back. The server reconnects by itself (backoff 1 s doubling to 30 s), redeclares the topology and restarts every consumer; `[RabbitMQ] Reconnected` in the logs and `/ready` 200 confirm it. No restart needed.
- **Data impact:** none for clients that retry: a batch gets 202 only after RabbitMQ has confirmed it. The SDKs retry 503. Messages a worker had not acked yet are redelivered after the reconnect.

## Messages piling up in a dead-letter queue

- **Symptoms:** a `*_dlq` count in `/metrics/system` is above 0 and growing.
- **Check:** look at a few messages in the RabbitMQ UI (Queues → `<name>_dlq` → *Get messages*, ack mode *Nack message requeue true* so they stay). The `x-death` header says why (`rejected` = the worker failed; `expired` = it waited over 24 h). Match the time with worker errors in the server logs.
- **Act:** fix the cause first (dependency down, bad deploy, malformed payload). Then move the messages back to the **worker queue, not the exchange**, so other workers don't process them twice: enable the shovel plugin (`rabbitmq-plugins enable rabbitmq_shovel rabbitmq_shovel_management`) and use *Move messages* on the DLQ page with destination queue `<name>_queue` (e.g. `aggregation_dlq` → `aggregation_queue`). Purge messages that can never succeed (malformed JSON).
- **Note:** raw-log inserts are idempotent; aggregation replays add to existing counters, so replay each message once.

## Redis unavailable or evicting

- **Symptoms:** ingest/RUM 500s, auth slow (cache misses → argon2 per request), live traffic blank.
- **Check:** `redis-cli INFO memory`, `evicted_keys`.
- **Act:** restore Redis; raise `maxmemory` if evictions are high (compose sets 256 MB + `allkeys-lru`, so rate-limit and idempotency keys can be evicted).
- **Note:** rate limits reset and idempotency guarantees lapse during an outage.

## PostgreSQL unavailable

- **Symptoms:** login, dashboards, aggregation fail; aggregation messages are rejected into `aggregation_dlq`.
- **Act:** restore PG; restart API if the pool doesn't recover.
- **Follow-up:** replay `aggregation_dlq` once PG is back (see *Messages piling up in a dead-letter queue*).

## MongoDB unavailable

- **Symptoms:** logs/traces pages fail; `RawLogWorker` rejects batches into `raw_log_dlq` (replay after recovery).
- **Act:** restore Mongo. Aggregates in PG are unaffected.

## Ingest 429s for a customer

- **Check:** the limit is **events per minute** (sliding window): `RATE_LIMIT_RPM` for FREE, 10× for PRO; RUM uses `RUM_RATE_LIMIT_RPM`. Current usage: `redis-cli --scan --pattern 'rate:ingest:<projectId>:*'` then `GET` the newest two keys. Owner tier: `GET tier:<ownerId>`.
- **Act:** clients should honour `Retry-After` (the SDKs do). Manual upgrade: `UPDATE subscriptions SET plan_tier = 'PRO', current_period_end = NOW() + INTERVAL '30 days' WHERE user_id = '<ownerId>'` then `DEL tier:<ownerId>`. PRO without a future `current_period_end` counts as FREE.

## Alert flapping (triggered / resolved over and over)

- **Cause:** a rule only notifies on state changes, so repeated notifications mean the metric keeps crossing the threshold (often a small window with little traffic).
- **Check:** `SELECT kind, value, triggered_at FROM alert_events WHERE alert_rule_id = … ORDER BY triggered_at DESC LIMIT 20;`
- **Act:** ask the owner to widen `windowMinutes` or adjust the threshold (`PATCH /api/v1/alerts/rules/:id`). To silence it now: `PATCH … {"isActive": false}` (or `UPDATE alert_rules SET is_active = false WHERE id = …`).

## Suspected leaked API key

1. Revoke the key from the dashboard or `DELETE /api/v1/keys/:id`. It stops working immediately.
2. If you revoked it directly in SQL instead (`UPDATE api_keys SET revoked_at = NOW() WHERE id = …`), also clear the cache: `redis-cli SET api_key:revoked:<id> 1 EX 600`, then `redis-cli DEL api_key:cache:$(redis-cli GET api_key:ref:<id>) api_key:ref:<id>`. Otherwise it keeps working for up to 5 minutes.
3. Issue a new key; check `audit_logs` and `api_keys.last_used_at`.

## Rotating `JWT_SECRET`

Invalidates all access tokens (15 min) and, when `JWT_REFRESH_SECRET` is unset, all refresh tokens too, which logs every user out. Announce, rotate, restart all API instances. Set `JWT_REFRESH_SECRET` explicitly if you want to rotate access keys without forcing re-login.

## Rotating `ARGON2_PEPPER`

**Invalidates every API and RUM key.** Only do this on a confirmed pepper leak; coordinate key reissue with all customers.

## Changing data retention

Request logs and raw browser events are deleted by Mongo TTL indexes whose lengths come from `apps/server/src/shared/constants/retention.ts`. Mongo does not update an existing TTL index when that value changes, so after deploying a new value also run, per database:

```js
db.runCommand({ collMod: 'api_logs', index: { keyPattern: { timestamp: 1 }, expireAfterSeconds: DAYS * 86400 } })
db.runCommand({ collMod: 'rum_raw_events', index: { keyPattern: { ingestedAt: 1 }, expireAfterSeconds: DAYS * 86400 } })
```

and `UPDATE projects SET log_retention_days = DAYS;` so Billing shows the new value. The integration test `retention.int.test.ts` fails if the index and the constant disagree.

## Restoring from backup

With the one-server setup (`C="docker compose -f infra/compose/docker-compose.prod.yml -f infra/compose/docker-compose.vps.yml --env-file infra/compose/.env"`):

1. `$C stop api` (workers run inside it).
2. On a new server: `$C up -d postgres mongo redis rabbitmq` and `$C run --rm migrate` first, so the schema and the row-level-security role exist.
3. `$C run --rm backup restore.sh --list`, then `$C run --rm backup restore.sh <id>`. It verifies the checksums, restores Postgres in one transaction (all or nothing) and replaces the Mongo collections.
4. `$C exec redis redis-cli FLUSHALL` (caches, rate limits and counters refer to the old data and rebuild).
5. `$C start api`, check `/ready`, sign in and spot-check a dashboard.

Refresh-token revocations live in Redis and are flushed in step 4; tokens issued before a password change stay refused (that check is in Postgres). To sign everyone out after a restore, rotate `JWT_REFRESH_SECRET`.
