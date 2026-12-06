CREATE TABLE IF NOT EXISTS user_session (
    session_token  TEXT PRIMARY KEY,
    account_id     BIGINT NOT NULL REFERENCES account(account_id) ON DELETE CASCADE,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at     TIMESTAMPTZ NOT NULL
);
