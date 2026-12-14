-- Signed-in sessions: one row per sign-in on a device. The refresh token carries the session id
-- (`sid`), and refreshing requires the row to be live, so signing out (one session or all) really
-- ends it. User-level data, like mfa_recovery_codes: no project_id, so no tenant policy.
CREATE TABLE IF NOT EXISTS user_sessions (
    id            VARCHAR(40)  PRIMARY KEY,
    user_id       VARCHAR(64)  NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    user_agent    VARCHAR(512),
    created_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    last_used_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    expires_at    TIMESTAMPTZ  NOT NULL,
    revoked_at    TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_user_sessions_user ON user_sessions (user_id) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_user_sessions_expires ON user_sessions (expires_at);

-- Defence in depth: a request scoped to a user sees only that user's sessions.
ALTER TABLE user_sessions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS user_isolation ON user_sessions;
CREATE POLICY user_isolation ON user_sessions
    USING (user_id = app_user_id())
    WITH CHECK (user_id = app_user_id());
