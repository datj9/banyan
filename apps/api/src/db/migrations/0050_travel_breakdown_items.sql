-- Migration 0050: travel_breakdown_items table
--
-- Stores user-supplied estimate rows for a business travel request, captured
-- at trip-creation time. Distinct from travel_expense_lines (post-trip receipts
-- for settlement); these are planning estimates the submitter enters by hand,
-- typically pre-seeded from per-diem + vehicle rates and then extended with
-- flights, hotels, visa fees, etc.

CREATE TABLE travel_breakdown_items (
  id          uuid         PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id     uuid         NOT NULL
                             REFERENCES business_travel_requests(id)
                             ON DELETE CASCADE,
  category    text         NOT NULL,
  description text,
  item_date   date,
  amount      numeric(14,2) NOT NULL,
  currency    text         NOT NULL,
  position    integer      NOT NULL,
  created_at  timestamptz  NOT NULL DEFAULT now()
);

CREATE INDEX idx_travel_breakdown_items_trip_position
  ON travel_breakdown_items (trip_id, position);
