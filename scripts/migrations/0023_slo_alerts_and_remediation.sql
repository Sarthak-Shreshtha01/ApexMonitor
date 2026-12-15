-- Alert rules on an SLO's burn rate (condition 'slo_burn_rate', threshold = burn multiple), and
-- automatic remediation: a webhook an owner sets on a rule, called when it fires (or only
-- recorded, in dry-run mode), at most once per cooldown. Each call is a remediation_runs row.
ALTER TABLE alert_rules ADD COLUMN IF NOT EXISTS slo_id BIGINT REFERENCES slos(id) ON DELETE CASCADE;
ALTER TABLE alert_rules ADD COLUMN IF NOT EXISTS remediation_url TEXT;
ALTER TABLE alert_rules ADD COLUMN IF NOT EXISTS remediation_dry_run BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE alert_rules ADD COLUMN IF NOT EXISTS remediation_cooldown_minutes INTEGER NOT NULL DEFAULT 30;
ALTER TABLE alert_rules ADD COLUMN IF NOT EXISTS last_remediated_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'alert_rules_slo_condition') THEN
    ALTER TABLE alert_rules ADD CONSTRAINT alert_rules_slo_condition
      CHECK ((condition_type = 'slo_burn_rate') = (slo_id IS NOT NULL));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'alert_rules_remediation_cooldown') THEN
    ALTER TABLE alert_rules ADD CONSTRAINT alert_rules_remediation_cooldown
      CHECK (remediation_cooldown_minutes BETWEEN 1 AND 1440);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS remediation_runs (
    id BIGSERIAL PRIMARY KEY,
    project_id VARCHAR(64) NOT NULL,
    alert_rule_id BIGINT REFERENCES alert_rules(id) ON DELETE SET NULL,
    alert_event_id BIGINT NOT NULL,
    rule_name TEXT NOT NULL,
    url TEXT NOT NULL,
    dry_run BOOLEAN NOT NULL,
    -- dry_run: recorded only; succeeded: 2xx; retrying: last attempt failed, more to come; failed: gave up
    status TEXT NOT NULL CHECK (status IN ('dry_run', 'succeeded', 'retrying', 'failed')),
    attempts INTEGER NOT NULL DEFAULT 0,
    response_status INTEGER,
    error TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT remediation_runs_event UNIQUE (alert_event_id)
);

CREATE INDEX IF NOT EXISTS idx_remediation_runs_project ON remediation_runs (project_id, id DESC);

ALTER TABLE remediation_runs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON remediation_runs;
CREATE POLICY tenant_isolation ON remediation_runs
    USING (project_id = ANY (app_project_ids()))
    WITH CHECK (project_id = ANY (app_project_ids()));
