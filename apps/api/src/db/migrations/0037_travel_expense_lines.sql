-- Migration 0037: travel_expense_lines table (HR-23)
--
-- Stores individual expense receipts submitted by employees as part of a
-- trip settlement. Each line captures both the original (receipt) currency
-- and the converted home-currency amount, mirroring the reimbursement_claims
-- multi-currency pattern (HR-13).

CREATE TABLE travel_expense_lines (
  id                uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id           uuid        NOT NULL
                                  REFERENCES business_travel_requests(id)
                                  ON DELETE CASCADE,
  employee_id       uuid        NOT NULL
                                  REFERENCES employees(id),
  original_amount   numeric(14,2) NOT NULL,
  original_currency text        NOT NULL,
  converted_amount  numeric(14,2) NOT NULL,
  converted_currency text       NOT NULL,
  exchange_rate_id  uuid        REFERENCES exchange_rates(id) ON DELETE SET NULL,
  expense_date      date        NOT NULL,
  vendor            text,
  description       text,
  receipt_file_id   uuid,
  line_status       text        NOT NULL DEFAULT 'draft',
  raw_ocr_text      text,
  ocr_confidence    numeric(4,3),
  ocr_source        text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_travel_expense_lines_trip_status
  ON travel_expense_lines (trip_id, line_status);

CREATE INDEX idx_travel_expense_lines_employee_date
  ON travel_expense_lines (employee_id, expense_date);
