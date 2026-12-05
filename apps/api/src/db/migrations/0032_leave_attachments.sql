-- HR-6: leave request file attachments
-- Mirrors the receipt_files pattern used for reimbursement claims.
-- A separate table keeps the leave_requests row slim and matches the
-- existing candidate_files / receipt_files convention.

CREATE TABLE IF NOT EXISTS leave_request_attachments (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  leave_request_id uuid NOT NULL REFERENCES leave_requests(id) ON DELETE CASCADE,
  uploaded_by_user_id uuid NOT NULL REFERENCES users(id),
  s3_bucket       text NOT NULL,
  s3_key          text NOT NULL,
  original_name   text NOT NULL,
  content_type    text NOT NULL,
  size_bytes      bigint NOT NULL,
  uploaded_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS leave_request_attachments_request_idx
  ON leave_request_attachments(leave_request_id);
