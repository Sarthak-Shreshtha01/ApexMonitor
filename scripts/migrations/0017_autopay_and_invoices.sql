-- PhonePe AutoPay (UPI mandates), renewals with retries, and GST invoices.
-- All rows are per user (billing is per account owner, like `subscriptions`), not per project.

-- Who the invoices are made out to.
CREATE TABLE IF NOT EXISTS billing_profiles (
    user_id      VARCHAR(64)  PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    legal_name   VARCHAR(200) NOT NULL,
    gstin        VARCHAR(15),                  -- for a business buyer (B2B), optional
    address      VARCHAR(500),
    state_code   CHAR(2),                      -- GST state code; decides CGST+SGST vs IGST
    updated_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- One AutoPay mandate per setup attempt. A user has at most one live mandate.
CREATE TABLE IF NOT EXISTS billing_mandates (
    merchant_subscription_id VARCHAR(63)  PRIMARY KEY,
    user_id                  VARCHAR(64)  NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    setup_order_id           VARCHAR(63)  NOT NULL UNIQUE,
    amount_paise             INTEGER      NOT NULL CHECK (amount_paise > 0),
    -- SETUP_PENDING | ACTIVE | PAUSED | CANCEL_REQUESTED | SETUP_FAILED | CANCELLED | REVOKED | EXPIRED
    state                    VARCHAR(32)  NOT NULL DEFAULT 'SETUP_PENDING',
    gateway_state            VARCHAR(32),
    redirect_url             TEXT,
    created_at               TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    activated_at             TIMESTAMPTZ,
    ended_at                 TIMESTAMPTZ,
    updated_at               TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_billing_mandates_live ON billing_mandates (user_id)
    WHERE state IN ('SETUP_PENDING', 'ACTIVE', 'PAUSED', 'CANCEL_REQUESTED');

-- Every debit: the first one (taken when the mandate is set up) and each renewal attempt.
CREATE TABLE IF NOT EXISTS billing_charges (
    merchant_order_id        VARCHAR(63)  PRIMARY KEY,
    merchant_subscription_id VARCHAR(63)  NOT NULL REFERENCES billing_mandates(merchant_subscription_id) ON DELETE CASCADE,
    user_id                  VARCHAR(64)  NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind                     VARCHAR(16)  NOT NULL,          -- SETUP | RENEWAL
    amount_paise             INTEGER      NOT NULL CHECK (amount_paise > 0),
    renews_period_end        TIMESTAMPTZ,                    -- RENEWAL: the period end it extends
    attempt                  INTEGER      NOT NULL DEFAULT 1,
    -- NOTIFY_PENDING | NOTIFIED | REDEEMING (RENEWAL), PENDING (SETUP), then COMPLETED | FAILED
    state                    VARCHAR(24)  NOT NULL,
    redeem_after             TIMESTAMPTZ,                    -- debit no sooner than 24 h after the notice
    next_check_at            TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    gateway_code             VARCHAR(64),
    created_at               TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    completed_at             TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_billing_charges_attempt
    ON billing_charges (merchant_subscription_id, renews_period_end, attempt) WHERE kind = 'RENEWAL';
CREATE INDEX IF NOT EXISTS idx_billing_charges_open
    ON billing_charges (next_check_at) WHERE state NOT IN ('COMPLETED', 'FAILED');
CREATE INDEX IF NOT EXISTS idx_billing_charges_user ON billing_charges (user_id, created_at DESC);

-- Gapless invoice numbers per Indian financial year (April-March, IST).
CREATE TABLE IF NOT EXISTS invoice_counters (
    financial_year VARCHAR(7) PRIMARY KEY,       -- e.g. 2026-27
    last_number    INTEGER    NOT NULL
);

-- One invoice per successful payment (source_ref = the payment's merchant order/transaction id).
-- Seller and buyer details are copied in, so an invoice never changes after it is issued.
CREATE TABLE IF NOT EXISTS invoices (
    id            BIGSERIAL    PRIMARY KEY,
    number        VARCHAR(16)  NOT NULL UNIQUE,
    user_id       VARCHAR(64)  NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    source_ref    VARCHAR(63)  NOT NULL UNIQUE,
    issued_at     TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    description   VARCHAR(200) NOT NULL,
    period_start  TIMESTAMPTZ  NOT NULL,
    period_end    TIMESTAMPTZ  NOT NULL,
    seller        JSONB        NOT NULL,
    buyer         JSONB        NOT NULL,
    taxable_paise INTEGER      NOT NULL,
    cgst_paise    INTEGER      NOT NULL DEFAULT 0,
    sgst_paise    INTEGER      NOT NULL DEFAULT 0,
    igst_paise    INTEGER      NOT NULL DEFAULT 0,
    total_paise   INTEGER      NOT NULL CHECK (total_paise > 0),
    CHECK (taxable_paise + cgst_paise + sgst_paise + igst_paise = total_paise)
);
CREATE INDEX IF NOT EXISTS idx_invoices_user ON invoices (user_id, issued_at DESC);
