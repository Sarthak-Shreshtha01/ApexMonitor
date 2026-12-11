-- Alert rules can notify a Slack channel (incoming-webhook URL) besides a generic webhook and email.
ALTER TABLE alert_rules ADD COLUMN IF NOT EXISTS notify_slack TEXT;
