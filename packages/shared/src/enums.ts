/**
 * Shared enum-like constants for cross-service type safety.
 * Use `AppRole.Employee` instead of the raw string `'employee'`.
 * The DB string values are preserved unchanged — no migration needed.
 */

export const AppRole = {
  Employee: 'employee',
  Manager: 'manager',
  Hr: 'hr',
  Director: 'director',
  SystemAdmin: 'system_admin',
  Finance: 'finance',
  Interviewer: 'interviewer',
} as const;
export type AppRole = (typeof AppRole)[keyof typeof AppRole];

export const LeaveAuditAction = {
  Created: 'created',
  Approved: 'approved',
  Rejected: 'rejected',
  Cancelled: 'cancelled',
  AdminAdjusted: 'admin_adjusted',
} as const;
export type LeaveAuditAction = (typeof LeaveAuditAction)[keyof typeof LeaveAuditAction];

export const RequestType = {
  Reimbursement: 'reimbursement',
  Leave: 'leave',
  Travel: 'travel',
  Overtime: 'overtime',
  PersonalData: 'personal_data',
} as const;
export type RequestType = (typeof RequestType)[keyof typeof RequestType];

export const DayPortion = {
  Full: 'full',
  FirstHalf: 'first_half',
  SecondHalf: 'second_half',
} as const;
export type DayPortion = (typeof DayPortion)[keyof typeof DayPortion];

export const LeaveStatus = {
  Pending: 'pending',
  Approved: 'approved',
  Rejected: 'rejected',
  Cancelled: 'cancelled',
} as const;
export type LeaveStatus = (typeof LeaveStatus)[keyof typeof LeaveStatus];

export const TRAVEL_BREAKDOWN_CATEGORIES = [
  'per_diem',
  'personal_vehicle',
  'transportation',
  'accommodation',
  'meals',
  'communication',
  'registration',
  'entertainment',
  'visa',
  'insurance',
  'other',
] as const;
export type TravelBreakdownCategory = (typeof TRAVEL_BREAKDOWN_CATEGORIES)[number];

/** Categories the user manually adds (excludes auto-calculated per_diem & personal_vehicle). */
export const MANUAL_BREAKDOWN_CATEGORIES = TRAVEL_BREAKDOWN_CATEGORIES.filter(
  (c): c is Exclude<TravelBreakdownCategory, 'per_diem' | 'personal_vehicle'> =>
    c !== 'per_diem' && c !== 'personal_vehicle',
);
