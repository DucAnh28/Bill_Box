CREATE TABLE IF NOT EXISTS user_biometric_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    device_label TEXT NOT NULL DEFAULT '',
    expires_at TIMESTAMPTZ NOT NULL,
    last_used_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_user_biometric_sessions_user_id
    ON user_biometric_sessions (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_user_biometric_sessions_expires_at
    ON user_biometric_sessions (expires_at);
