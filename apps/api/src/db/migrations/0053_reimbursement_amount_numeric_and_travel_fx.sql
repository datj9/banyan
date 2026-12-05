-- Migration 0053: fractional-cents safety + travel FX symmetry with reimbursement
--
-- 1) reimbursement_claims.amount_idr was INTEGER, which cannot represent
--    USD cents (or any fractional currency). Combined with the FE input
--    stripping all non-digits, a user typing "$193.85" stored 19385 — a
--    100× overshoot once multiplied by the FX rate. This widens the column
--    to numeric(14,2). Existing integer values widen losslessly (19385
--    becomes 19385.00; data semantics unchanged for rows already in the DB).
--
-- 2) business_travel_requests had only payout_amount/payout_currency, while
--    reimbursement_claims tracked the full FX trail (original_amount,
--    original_currency, converted_amount, converted_currency,
--    exchange_rate_id). Travel needs the same trail so the trip detail view
--    and approver UI can show the original receipt currency and the home-
--    currency equivalent — matching what reimbursement already does.

-- (1) ---------------------------------------------------------------
ALTER TABLE reimbursement_claims
  ALTER COLUMN amount_idr TYPE numeric(14, 2) USING amount_idr::numeric(14, 2);

COMMENT ON COLUMN reimbursement_claims.amount_idr IS
  'Raw amount in `currency` (column name kept for back-compat). '
  'Stored as numeric(14,2) so 2-decimal currencies like USD can hold cents.';

-- (2) ---------------------------------------------------------------
ALTER TABLE business_travel_requests
  ADD COLUMN original_amount    numeric(14, 2) DEFAULT NULL,
  ADD COLUMN original_currency  text           DEFAULT NULL,
  ADD COLUMN converted_amount   numeric(14, 2) DEFAULT NULL,
  ADD COLUMN converted_currency text           DEFAULT NULL,
  ADD COLUMN exchange_rate_id   uuid           DEFAULT NULL
    REFERENCES exchange_rates(id) ON DELETE SET NULL;

COMMENT ON COLUMN business_travel_requests.original_amount IS
  'Raw amount the employee submitted, in original_currency. '
  'Derived from per-diem + vehicle breakdown total at create time.';
COMMENT ON COLUMN business_travel_requests.converted_amount IS
  'Original amount converted to the employee''s home currency at the '
  'historical FX rate effective on start_date.';
COMMENT ON COLUMN business_travel_requests.exchange_rate_id IS
  'FK to the exchange_rates row used for converted_amount. NULL when '
  'original_currency = home currency (no conversion) or when the live '
  'OpenExchangeRates fallback was used (no DB row exists for the date).';
