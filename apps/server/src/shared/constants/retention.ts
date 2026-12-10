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
