/**
 * Decides what to do when the requested login email already exists in the
 * users table while creating a login account for an employee.
 *
 * An orphaned account (employeeId === null) can happen when the previously
 * linked employee was deleted (FK is ON DELETE SET NULL) or when the account
 * was provisioned out-of-band (e.g. Google SSO). The employee list joins on
 * users.employee_id, so an orphan never sets loginEmail and the "Create
 * Account" button stays visible — yet the email is already taken. Adopting the
 * orphan links it to the employee instead of failing with a 409.
 */
export type EmailCollisionUser = {
  id: string;
  employeeId: string | null;
};

export type EmailCollisionPlan =
  | { kind: 'create' }
  | { kind: 'adopt'; userId: string }
  | { kind: 'conflict' };

export function resolveEmailCollision(
  collision: EmailCollisionUser | undefined,
): EmailCollisionPlan {
  if (!collision) return { kind: 'create' };
  if (collision.employeeId === null) return { kind: 'adopt', userId: collision.id };
  return { kind: 'conflict' };
}
