-- A pin follows the merchant, not one historical amount or category.
CREATE TABLE transaction_pins (
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    type TEXT NOT NULL CHECK (type IN ('expense', 'income')),
    merchant_key TEXT NOT NULL CHECK (merchant_key <> ''),
    PRIMARY KEY (user_id, type, merchant_key)
);
