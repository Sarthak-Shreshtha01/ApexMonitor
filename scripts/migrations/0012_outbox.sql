-- v12: transactional outbox (ADR-0006)
-- Side effects that must follow a database write (alert webhooks and realtime events today)
-- are inserted here in the same statement/transaction as the write, then delivered by the
-- outbox relay in each replica (claims with FOR UPDATE SKIP LOCKED + a lease). Delivery is at
-- least once; receivers dedupe by the event id in the payload.
CREATE TABLE IF NOT EXISTS outbox (
    id            BIGSERIAL    PRIMARY KEY,
    topic         VARCHAR(64)  NOT NULL,                 -- alert.realtime | alert.webhook
    project_id    VARCHAR(64)  REFERENCES projects(id) ON DELETE CASCADE,
    payload       JSONB        NOT NULL,
    created_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    available_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),   -- next attempt not before
    locked_until  TIMESTAMPTZ,                           -- lease of the replica delivering it
    attempts      INTEGER      NOT NULL DEFAULT 0,
    last_error    TEXT,
    delivered_at  TIMESTAMPTZ,
    failed_at     TIMESTAMPTZ                            -- gave up (attempts exhausted or permanent error)
);

-- Due rows, oldest first; delivered and failed rows drop out of the index.
CREATE INDEX IF NOT EXISTS idx_outbox_due ON outbox (available_at, id)
    WHERE delivered_at IS NULL AND failed_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_outbox_delivered ON outbox (delivered_at) WHERE delivered_at IS NOT NULL;
