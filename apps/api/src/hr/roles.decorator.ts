import { SetMetadata } from '@nestjs/common';
export type AppRole =
  | 'employee'
  | 'manager'
  | 'hr'
  | 'director'
  | 'system_admin'
  | 'finance'
  | 'interviewer';
export const ROLES_KEY = 'roles';
export const Roles = (...roles: AppRole[]) => SetMetadata(ROLES_KEY, roles);

/** Roles that can approve leave/reimbursement/travel requests. */
export const APPROVER_ROLES: ReadonlySet<AppRole> = new Set([
  'hr',
  'manager',
  'director',
  'system_admin',
]);
