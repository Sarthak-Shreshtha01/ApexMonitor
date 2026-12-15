-- Service level objectives: a target share of good requests over a rolling window, per project,
-- optionally for one endpoint. Availability: good = not a 5xx. Latency: good = at most
-- threshold_ms (from the hourly histograms). Evaluated on read from hourly_metrics.
CREATE TABLE IF NOT EXISTS slos (
    id BIGSERIAL PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('availability', 'latency')),
    method TEXT,
    endpoint TEXT,
    target NUMERIC(6, 3) NOT NULL CHECK (target > 0 AND target < 100),
    threshold_ms INTEGER CHECK (threshold_ms IS NULL OR threshold_ms > 0),
    window_days INTEGER NOT NULL CHECK (window_days IN (7, 30)),
    created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT slo_latency_threshold CHECK ((kind = 'latency') = (threshold_ms IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS idx_slos_project ON slos (project_id, id);

ALTER TABLE slos ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON slos;
CREATE POLICY tenant_isolation ON slos
    USING (project_id = ANY (app_project_ids()))
    WITH CHECK (project_id = ANY (app_project_ids()));
