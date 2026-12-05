-- Migration 0051: reimbursement workflow_amount columns
--
-- Adds workflow_amount + workflow_currency columns to reimbursement_claims.
-- These store the IDR-normalized amount used for workflow template matching,
-- so routing thresholds (e.g. amountIdr_gt: 5000000) are consistent regardless
-- of the employee's home currency (IDR vs VND) or submission currency (IDR/USD/VND).
--
-- Before HR-13: amountIdr stored the raw input, and workflow templates compared
-- that raw value against IDR thresholds — causing e.g. a USD 400 claim
-- (~IDR 6.4M) to evaluate "400 > 5,000,000 → false" and route to the wrong
-- approval tier.
--
-- For non-pending status rows (draft/cancelled/rejected/approved) these will be
-- NULL; they are only written at submission time.

ALTER TABLE reimbursement_claims
  ADD COLUMN workflow_amount numeric(16, 2) DEFAULT NULL,
  ADD COLUMN workflow_currency text DEFAULT NULL;

COMMENT ON COLUMN reimbursement_claims.workflow_amount IS
  'IDR-normalized amount used for workflow template routing. '
  'Computed as home-currency equivalent then converted to IDR. '
  'Always stored as IDR so template thresholds (e.g. amountIdr_gt:5000000) '
  'are consistent regardless of employee country or submission currency.';
COMMENT ON COLUMN reimbursement_claims.workflow_currency IS
  'Always ''IDR''. Present for clarity; the workflow engine uses workflow_amount only.';