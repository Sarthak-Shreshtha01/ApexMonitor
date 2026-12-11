-- v14: subscription periods (KI-7)
-- A payment buys one period of PRO. Before this, one payment meant PRO forever. The plan in
-- effect is PRO only while current_period_end is in the future; it is checked when read, so
-- nothing has to run for a subscription to end.
ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS current_period_end TIMESTAMPTZ;

-- Existing PRO subscriptions keep the 30 days they paid for, counted from their last payment.
UPDATE subscriptions
   SET current_period_end = updated_at + INTERVAL '30 days'
 WHERE plan_tier = 'PRO' AND current_period_end IS NULL;
