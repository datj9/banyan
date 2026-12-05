// Pure helpers for the workflow engine — no database access, easy to unit-test.

export type EscalationReason = 'sla_exceeded' | 'unassigned';

/**
 * Compute the SLA deadline for a step. Returns null when the step has no SLA
 * configured. `slaHours` is interpreted as wall-clock hours from `now`.
 */
export function computeSlaDueAt(now: Date, slaHours: number | null | undefined): Date | null {
  if (slaHours === null || slaHours === undefined) return null;
  if (!Number.isFinite(slaHours) || slaHours <= 0) return null;
  return new Date(now.getTime() + slaHours * 60 * 60 * 1000);
}

/**
 * Pick the resolved approver for an instance given:
 *  - the resolver's primary candidate (from the step's rule),
 *  - the template-level fallback configured by the admin,
 *  - the global fallback (first system_admin) used as last resort.
 *
 * Returns the chosen userId and a flag indicating whether the resolution
 * had to fall back. When everything is null the caller should mark the
 * instance `unassigned` so admins can pick someone manually.
 */
export interface ResolutionOutcome {
  userId: string | null;
  usedFallback: boolean;
  unassigned: boolean;
}

export function pickApprover(
  primary: string | null,
  templateFallback: string | null,
  globalFallback: string | null,
): ResolutionOutcome {
  if (primary) return { userId: primary, usedFallback: false, unassigned: false };
  if (templateFallback) return { userId: templateFallback, usedFallback: true, unassigned: false };
  if (globalFallback) return { userId: globalFallback, usedFallback: true, unassigned: false };
  return { userId: null, usedFallback: true, unassigned: true };
}
