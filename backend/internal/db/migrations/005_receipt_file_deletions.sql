-- Outlives the attachment so a storage outage cannot lose a deletion request.
CREATE TABLE receipt_file_deletions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL,
    attachment_id UUID NOT NULL,
    local_rel_path TEXT NOT NULL DEFAULT '',
    drive_file_id TEXT NOT NULL DEFAULT '',
    retry_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (local_rel_path <> '' OR drive_file_id <> '')
);
CREATE INDEX idx_receipt_file_deletions_retry ON receipt_file_deletions (retry_at, id);
CREATE INDEX idx_receipt_jobs_attachment ON receipt_jobs (attachment_id);
CREATE INDEX idx_transactions_attachment ON transactions (attachment_id) WHERE attachment_id IS NOT NULL;
