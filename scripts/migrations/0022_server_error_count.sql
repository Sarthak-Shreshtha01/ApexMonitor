-- 5xx responses per hourly aggregate, for availability SLOs (a 4xx is usually the caller's fault).
-- NULL = not counted (rows written before this column); readers fall back to error_count, and
-- scripts/backfill-server-errors.mjs recomputes it from the raw logs while they are kept.
ALTER TABLE hourly_metrics ADD COLUMN IF NOT EXISTS server_error_count INTEGER;
