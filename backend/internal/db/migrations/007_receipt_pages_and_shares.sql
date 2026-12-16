-- The first attachment remains the job and transaction reference for old clients.
ALTER TABLE attachments
    ADD COLUMN receipt_parent_id UUID REFERENCES attachments(id) ON DELETE SET NULL,
    ADD COLUMN receipt_position SMALLINT,
    ADD CONSTRAINT receipt_page_order CHECK (
        receipt_parent_id IS NULL OR
        (receipt_parent_id <> id AND receipt_position IS NOT NULL AND receipt_position BETWEEN 2 AND 5)
    );
CREATE UNIQUE INDEX idx_receipt_pages ON attachments(receipt_parent_id, receipt_position)
    WHERE receipt_parent_id IS NOT NULL;

ALTER TABLE receipt_jobs
    ADD COLUMN ai_destination TEXT NOT NULL DEFAULT '',
    ADD COLUMN split_count INTEGER NOT NULL DEFAULT 1 CHECK (split_count BETWEEN 1 AND 1000);
ALTER TABLE transactions
    ADD COLUMN split_count INTEGER NOT NULL DEFAULT 1,
    ADD COLUMN receipt_total_vnd BIGINT,
    ADD CONSTRAINT valid_receipt_share CHECK (
        (split_count = 1 AND receipt_total_vnd IS NULL) OR
        (type = 'expense' AND split_count BETWEEN 2 AND 1000 AND receipt_total_vnd IS NOT NULL
          AND receipt_total_vnd >= split_count AND amount_vnd = 1 + (receipt_total_vnd - 1) / split_count)
    );
