-- Enforce case-insensitive uniqueness on user email inside DB_SCHEMA.
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_lower
    ON users (LOWER(email));
