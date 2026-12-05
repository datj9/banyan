/**
 * Test DB fixtures helpers shared across integration tests.
 *
 * `resetCandidateState` replaces the previous `TRUNCATE candidates RESTART
 * IDENTITY CASCADE` pattern. HR-18 slice 6 added `employees.candidate_id`
 * (FK → candidates), which means a TRUNCATE CASCADE on candidates now
 * chains through employees → users (because `users.employee_id` FK →
 * employees). Wiping users mid-test breaks every fixture login. We DELETE
 * in dependency order instead so user fixtures survive.
 */
import { sql } from 'drizzle-orm';
import type { Db } from '@/db/db.module';

export async function resetCandidateState(db: Db): Promise<void> {
  // Order: delete leaves first, then parents. Anything that references
  // candidates / employees-as-drafts must be wiped before we can DELETE
  // candidates / draft employees themselves.
  await db.execute(sql`DELETE FROM offers`);
  await db.execute(sql`DELETE FROM interview_round_outcomes`);
  await db.execute(sql`DELETE FROM interview_feedback`);
  await db.execute(sql`DELETE FROM interview_interviewers`);
  await db.execute(sql`DELETE FROM interviews`);
  await db.execute(sql`DELETE FROM candidate_round_sequence`);
  await db.execute(sql`DELETE FROM cv_summaries`);
  await db.execute(sql`DELETE FROM candidate_files`);
  // candidate_events is append-only at the trigger level; CI rig truncates
  // it with cascade via the test, but DELETE is allowed when not behind a
  // trigger-disabled session. Use TRUNCATE here — candidate_events has no
  // FK that would cascade into users.
  await db.execute(sql`TRUNCATE candidate_events RESTART IDENTITY`);
  // Drafts created by the become-employee wizard. We can't TRUNCATE
  // employees (cascades to users) so DELETE only the rows we own.
  await db.execute(sql`DELETE FROM employee_payroll_profiles WHERE employee_id IN (SELECT id FROM employees WHERE candidate_id IS NOT NULL)`);
  await db.execute(sql`DELETE FROM employees WHERE candidate_id IS NOT NULL`);
  await db.execute(sql`DELETE FROM candidates`);
}

/**
 * Wipe round templates between tests. Separated from `resetCandidateState`
 * because not every test cares about templates.
 */
export async function resetRoundTemplates(db: Db): Promise<void> {
  await db.execute(sql`DELETE FROM round_type_templates`);
}
