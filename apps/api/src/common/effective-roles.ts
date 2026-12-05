import { Request } from 'express';
import { AppRole, APPROVER_ROLES } from '@/hr/roles.decorator';

/**
 * Request type with authenticated user payload (JWT).
 * Shared across controllers so inline role checks stay consistent.
 */
export interface AuthedRequest extends Request {
  user: { id: string; email: string; role: AppRole; extraRoles?: AppRole[] };
}

/** True when the user holds `role` as primary or extra role. */
export function hasEffectiveRole(req: AuthedRequest, ...roles: AppRole[]): boolean {
  const effective: AppRole[] = [req.user.role, ...(req.user.extraRoles ?? [])];
  return roles.some((r) => effective.includes(r));
}

/** True when any of the user's effective roles is an approver role. */
export function hasAnyApproverRole(req: AuthedRequest): boolean {
  return [req.user.role, ...(req.user.extraRoles ?? [])].some((role) => APPROVER_ROLES.has(role));
}
