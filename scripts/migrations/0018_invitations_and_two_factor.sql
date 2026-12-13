-- v18: project invitations by email, and two-factor sign-in (TOTP + recovery codes)

-- Invitations: a single-use emailed link. Only the SHA-256 of the token is stored. The invitee
-- accepts while signed in to an account with the invited address; accepting adds the
-- membership. Open = not accepted, not revoked, not expired.
CREATE TABLE IF NOT EXISTS project_invitations (
    id           BIGSERIAL    PRIMARY KEY,
    project_id   VARCHAR(64)  NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    email        VARCHAR(255) NOT NULL,
    role         VARCHAR(20)  NOT NULL CHECK (role IN ('owner', 'developer')),
    token_hash   CHAR(64)     NOT NULL UNIQUE,
    invited_by   VARCHAR(64)  REFERENCES users(id) ON DELETE SET NULL,
    expires_at   TIMESTAMPTZ  NOT NULL,
    accepted_at  TIMESTAMPTZ,
    accepted_by  VARCHAR(64)  REFERENCES users(id) ON DELETE SET NULL,
    revoked_at   TIMESTAMPTZ,
    created_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- At most one pending invitation per project and address (re-inviting replaces it).
CREATE UNIQUE INDEX IF NOT EXISTS idx_project_invitations_pending
    ON project_invitations (project_id, lower(email))
    WHERE accepted_at IS NULL AND revoked_at IS NULL;

ALTER TABLE project_invitations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON project_invitations;
CREATE POLICY tenant_isolation ON project_invitations
    USING (project_id = ANY (app_project_ids()))
    WITH CHECK (project_id = ANY (app_project_ids()));

-- Two-factor sign-in. The TOTP secret is stored encrypted (AES-256-GCM, key derived from
-- ARGON2_PEPPER). totp_last_step is the last accepted 30-second step, so a code is never
-- accepted twice.
ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_secret_enc TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_enabled_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_last_step BIGINT;

-- Single-use recovery codes for a lost authenticator; only their SHA-256 is stored.
CREATE TABLE IF NOT EXISTS mfa_recovery_codes (
    id         BIGSERIAL    PRIMARY KEY,
    user_id    VARCHAR(64)  NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    code_hash  CHAR(64)     NOT NULL,
    used_at    TIMESTAMPTZ,
    created_at TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    UNIQUE (user_id, code_hash)
);
