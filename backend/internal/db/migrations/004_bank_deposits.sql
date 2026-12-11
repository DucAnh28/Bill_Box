CREATE TABLE bank_deposits (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    reminder_id INTEGER GENERATED ALWAYS AS IDENTITY (START WITH 10000) UNIQUE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    bank TEXT NOT NULL CHECK (length(trim(bank)) BETWEEN 1 AND 120),
    principal BIGINT NOT NULL CHECK (principal > 0),
    rate_bps INTEGER NOT NULL CHECK (rate_bps BETWEEN 0 AND 10000),
    start_date DATE NOT NULL,
    maturity DATE NOT NULL CHECK (maturity > start_date),
    decision TEXT CHECK (decision IN ('compound','principal','close')),
    actual_interest BIGINT CHECK (actual_interest >= 0),
    CHECK ((decision IS NULL) = (actual_interest IS NULL))
);
CREATE INDEX bank_deposits_user_maturity ON bank_deposits(user_id, maturity);
