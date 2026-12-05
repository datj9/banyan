/**
 * Reimbursement-domain error codes (HR-13 + HR-14).
 * Leave codes live in leave-error-codes.ts.
 * Travel settlement codes (HR-23) are in TRAVEL_ERROR_CODES below.
 */
export const REIMB_ERROR_CODES = {
  FX_RATE_MISSING: 'REIMB_FX_RATE_MISSING',
  CURRENCY_NOT_SUPPORTED: 'REIMB_CURRENCY_NOT_SUPPORTED',
  HOME_CURRENCY_UNRESOLVED: 'REIMB_HOME_CURRENCY_UNRESOLVED',
  REPORT_TOO_LARGE: 'REIMB_REPORT_TOO_LARGE',
  REPORT_DATE_RANGE_INVALID: 'REIMB_REPORT_DATE_RANGE_INVALID',
} as const;

export type ReimbErrorCode = (typeof REIMB_ERROR_CODES)[keyof typeof REIMB_ERROR_CODES];

/**
 * Travel settlement error codes (HR-23).
 *
 * FX errors reuse REIMB_ERROR_CODES.FX_RATE_MISSING and
 * REIMB_ERROR_CODES.HOME_CURRENCY_UNRESOLVED — semantics are identical.
 * Only travel-specific guard failures get new codes here.
 */
export const TRAVEL_ERROR_CODES = {
  /** Line is not in `draft` state and cannot be edited or deleted. */
  LINE_NOT_DRAFT: 'TRAVEL_LINE_NOT_DRAFT',
  /** Caller is not the owner of the expense line. */
  LINE_NOT_OWNED: 'TRAVEL_LINE_NOT_OWNED',
  /** Settlement submitted with zero expense lines. */
  SETTLEMENT_EMPTY: 'TRAVEL_SETTLEMENT_EMPTY',
  /** Line or settlement operation requires trip status to be `approved`. */
  TRIP_NOT_APPROVED: 'TRAVEL_TRIP_NOT_APPROVED',
  /** Line or settlement operation requires trip endDate to be in the past. */
  TRIP_NOT_ENDED: 'TRAVEL_TRIP_NOT_ENDED',
} as const;

export type TravelErrorCode = (typeof TRAVEL_ERROR_CODES)[keyof typeof TRAVEL_ERROR_CODES];
