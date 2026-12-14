/**
 * How long raw data is kept. Enforced by Mongo TTL indexes (logs.schema.ts, rum.schema.ts) and
 * recorded on every project (`projects.log_retention_days`), which the dashboard shows.
 *
 * Mongo never changes an existing TTL index when the schema changes: if you change a value here,
 * also run `collMod` on the existing collections (see docs/operations).
 */
export const LOG_RETENTION_DAYS = 90;
export const RUM_RAW_EVENT_RETENTION_DAYS = 7;

export const DAY_SECONDS = 86_400;

/**
 * Postgres keeps summaries longer than raw data; RetentionWorker deletes older rows every hour.
 * Hourly aggregates and alert history: 400 days (a year plus a month, for year-on-year views).
 * Insights point at request logs, so they go when the logs they describe do.
 */
export const AGGREGATE_RETENTION_DAYS = 400;
export const ALERT_EVENT_RETENTION_DAYS = 400;
export const INSIGHT_RETENTION_DAYS = LOG_RETENTION_DAYS;

/** Ended sessions (expired or signed out; revoking also sets expires_at) are deleted this long after. */
export const ENDED_SESSION_RETENTION_DAYS = 30;
