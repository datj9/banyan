/**
 * Shared API response types for cross-package type safety.
 * These types represent common API response shapes used across web and api apps.
 */

// ─── User / Auth ───────────────────────────────────────────────────────────────

import type { AppRole } from './enums';
export type SharedUserRole = AppRole;

/** Minimal user info returned in auth responses */
export interface SharedUserSummary {
  id: string;
  email: string;
  role: SharedUserRole;
  extraRoles?: SharedUserRole[];
}

/** Response from /api/auth/me or similar endpoints */
export interface SharedAuthUserResponse {
  user: SharedUserSummary;
}

/** Response from /api/auth/login */
export interface SharedAuthResponse {
  user: SharedUserSummary;
  accessToken: string;
}

// ─── Employee ─────────────────────────────────────────────────────────────────

/** Basic employee info used in org-chart, lists, etc. */
export interface SharedEmployeeSummary {
  id: string;
  employeeCode: string;
  fullName: string;
  email: string;
  phone: string | null;
  jobGrade: string;
  employmentStatus: string;
  costCenterId: string | null;
  costCenterName: string | null;
  managerId: string | null;
  managerName: string | null;
  joinDate: string;
  separationDate: string | null;
  probationEndDate: string | null;
  countryCode: string;
  active: boolean;
  loginEmail: string | null;
  additionalRoles: string[];
}

// ─── Generic API Wrappers ───────────────────────────────────────────────────

/** Standard wrapper for endpoints returning a list of items */
export interface SharedListResponse<T> {
  items: T[];
}

/** Response for permission/route endpoints */
export interface SharedRoutesResponse {
  routeKeys: string[];
}
