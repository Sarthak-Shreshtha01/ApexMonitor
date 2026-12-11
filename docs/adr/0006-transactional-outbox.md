# 0006. Transactional outbox for side effects of database writes

- **Status:** Accepted
- **Date:** 2026-12-10
- **Deciders:** project owner

## Context

When an alert rule changes state, the alert worker commits the new state and the `alert_events` row, then sends the webhook and the realtime event straight away, fire-and-forget. If the process dies between the commit and the send, or the receiver is briefly down, that notification is lost. Nothing retries it, and nothing records that it was never delivered. The same gap will apply to every future notification (email, Slack, billing receipts) and to messages that must follow a write.

## Decision

- Side effects that must follow a database write are written to an `outbox` table **in the same statement or transaction** as the write. The alert transition is a single SQL statement; it inserts the state change, the `alert_events` row and the outbox rows together.
- One outbox row per effect (`alert.realtime`, `alert.webhook`, `alert.slack`, `alert.email`), so a failing webhook never repeats the realtime event.
- A relay in every replica claims due rows with `UPDATE … WHERE id IN (SELECT … FOR UPDATE SKIP LOCKED) RETURNING`, setting a lease (`locked_until`). Replicas never deliver the same row at the same time, and a crashed replica's lease expires so another picks the row up.
- Delivery is **at least once**. Failures retry with exponential backoff (30 s doubling, capped at 1 h) up to 10 attempts (about 3 hours), then the row is marked `failed_at` with `last_error` and kept for inspection. Errors retrying can't fix (a URL the SSRF guard refuses) fail at once. Delivered rows are deleted after 7 days.
- Receivers deduplicate by message id: webhooks carry `X-ApexMonitor-Event-Id` and `eventId` in the body.
- RabbitMQ is not involved today, because no current publish follows a database write (ingest publishes before anything is stored). When one does, it goes through the outbox with a `rabbitmq.publish` topic, using `publish()`.

## Alternatives considered

| Option | Pros | Cons |
|---|---|---|
| Keep fire-and-forget | Simple | Lost notifications, no visibility |
| Retry in memory | Small change | Lost on crash or deploy; duplicates across replicas |
| Publish to RabbitMQ after commit | Durable once published | The gap between commit and publish remains |
| Debezium / logical-decoding CDC | No polling | Another service to operate; overkill at this size |

## Consequences

- Alert notifications survive crashes, deploys and receiver outages up to about 3 hours.
- A receiver may get the same notification twice and must dedupe by event id (documented).
- One more table and a polling loop (default every 2 s, woken immediately after an alert transition in the same process).
