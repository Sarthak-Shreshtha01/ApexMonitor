-- v15: password reset and email verification
-- Single-use links sent by email. Only the SHA-256 of a token is stored, so a database
-- reader can't use a pending link. `email` is the address the link was sent to: verifying
-- confirms that address, not whatever the account's email is later.
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMPTZ;
-- Refresh tokens issued before this moment are refused (a reset signs out every session).
ALTER TABLE users ADD COLUMN IF NOT EXISTS password_changed_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS account_tokens (
    id          BIGSERIAL    PRIMARY KEY,
    user_id     VARCHAR(64)  NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    purpose     VARCHAR(32)  NOT NULL CHECK (purpose IN ('password_reset', 'email_verification')),
    token_hash  CHAR(64)     NOT NULL UNIQUE,
    email       VARCHAR(255) NOT NULL,
    expires_at  TIMESTAMPTZ  NOT NULL,
    used_at     TIMESTAMPTZ,
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- Open links per user and purpose (to retire older ones and throttle new ones).
CREATE INDEX IF NOT EXISTS idx_account_tokens_open ON account_tokens (user_id, purpose, created_at)
    WHERE used_at IS NULL;
