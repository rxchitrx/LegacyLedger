BEGIN;

ALTER TABLE asset
    ADD COLUMN IF NOT EXISTS branch_name TEXT,
    ADD COLUMN IF NOT EXISTS value_band TEXT
        CHECK (value_band IN ('UNDER_5L', 'BETWEEN_5L_15L', 'OVER_15L', 'UNKNOWN')),
    ADD COLUMN IF NOT EXISTS maturity_date DATE;
ALTER TABLE account ADD COLUMN IF NOT EXISTS is_erased BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE person
    ADD COLUMN IF NOT EXISTS contact_email TEXT,
    ADD COLUMN IF NOT EXISTS contact_phone TEXT;

UPDATE user_session
SET session_token = encode(digest(session_token, 'sha256'), 'hex')
WHERE session_token !~ '^[0-9a-f]{64}$';

CREATE TABLE IF NOT EXISTS login_attempt (
    attempt_id BIGSERIAL PRIMARY KEY,
    rate_key TEXT NOT NULL,
    attempted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS login_attempt_rate_key_time_idx ON login_attempt (rate_key, attempted_at DESC);

-- Status was unrestricted; preserve all historical values and the existing channel check.
ALTER TABLE notification
    ADD COLUMN IF NOT EXISTS delivery_detail TEXT,
    ADD COLUMN IF NOT EXISTS attempted_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

COMMIT;
