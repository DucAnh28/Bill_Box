-- Counterparty account-number category & friendly name memory (inside DB_SCHEMA via search_path)
-- Never prefix application tables with public.

ALTER TABLE transactions
    ADD COLUMN IF NOT EXISTS counterparty_bank TEXT NOT NULL DEFAULT '';

ALTER TABLE transactions
    ADD COLUMN IF NOT EXISTS counterparty_account TEXT NOT NULL DEFAULT '';

ALTER TABLE transactions
    ADD COLUMN IF NOT EXISTS suggestion_source TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_transactions_user_counterparty_account
    ON transactions (user_id, counterparty_account)
    WHERE counterparty_account <> '';

CREATE TABLE IF NOT EXISTS counterparty_rules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    tx_type TEXT NOT NULL CHECK (tx_type IN ('income', 'expense')),
    counterparty_bank TEXT NOT NULL DEFAULT '',
    counterparty_account TEXT NOT NULL CHECK (counterparty_account <> ''),
    category_id UUID REFERENCES categories(id) ON DELETE SET NULL,
    preferred_merchant TEXT NOT NULL DEFAULT '',
    hit_count INT NOT NULL DEFAULT 1 CHECK (hit_count >= 1),
    last_used_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id, tx_type, counterparty_bank, counterparty_account)
);

CREATE INDEX IF NOT EXISTS idx_counterparty_rules_user_lookup
    ON counterparty_rules (user_id, tx_type, counterparty_account, last_used_at DESC);
