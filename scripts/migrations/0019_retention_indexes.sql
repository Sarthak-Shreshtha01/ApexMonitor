-- Time-only indexes so RetentionWorker can delete old rows across all projects without a full scan
-- (KI-53). The existing indexes all lead with project_id.
CREATE INDEX IF NOT EXISTS idx_hm_hour_bucket ON hourly_metrics (hour_bucket);
CREATE INDEX IF NOT EXISTS idx_hrm_hour_bucket ON hourly_rum_metrics (hour_bucket);
CREATE INDEX IF NOT EXISTS idx_insights_created_at ON insights (created_at);
CREATE INDEX IF NOT EXISTS idx_ae_triggered_at ON alert_events (triggered_at);
