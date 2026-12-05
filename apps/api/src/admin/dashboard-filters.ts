/**
 * Shared dashboard filter utilities (HR-13).
 *
 * Defines time-window logic for the 3 new dashboard endpoints:
 *   - week  → last 7 days, bucket by YYYY-MM-DD
 *   - month → last 30 days, bucket by YYYY-Www
 *   - year  → last 12 months, bucket by YYYY-MM
 *
 * Returns a Drizzle `sql` fragment for the GROUP BY period expression and a
 * `Date` lower bound for the WHERE clause.
 */
import { sql } from 'drizzle-orm';

export type TimeWindow = 'week' | 'month' | 'year';

export interface WindowBounds {
  /** Lower-bound Date for the WHERE submittedAt >= since clause. */
  since: Date;
  /**
   * Drizzle sql fragment that produces the period label for GROUP BY.
   * Assumes the column being grouped is `submitted_at` from whatever table
   * the caller is querying.  Caller must adapt the column reference if needed.
   */
  periodSql: ReturnType<typeof sql<string>>;
}

/**
 * Build the time-window lower bound and GROUP BY period expression.
 *
 * Column used: the caller passes in a Drizzle column reference for the
 * timestamp field.  The default is the `submitted_at` column referenced
 * as a raw SQL string since it is shared across leave, reimbursement, and
 * travel tables.
 */
export function buildWindowBounds(window: TimeWindow, columnRef = 'submitted_at'): WindowBounds {
  const now = new Date();
  let since: Date;
  let periodSql: ReturnType<typeof sql<string>>;

  if (window === 'week') {
    // Last 7 days — bucket by ISO date YYYY-MM-DD
    since = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    periodSql = sql<string>`to_char(${sql.raw(columnRef)} AT TIME ZONE 'UTC', 'YYYY-MM-DD')`;
  } else if (window === 'month') {
    // Last 30 days — bucket by ISO week YYYY-Www
    since = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    periodSql = sql<string>`to_char(${sql.raw(columnRef)} AT TIME ZONE 'UTC', 'IYYY-"W"IW')`;
  } else {
    // year — last 12 months — bucket by YYYY-MM
    since = new Date(now.getTime() - 365 * 24 * 60 * 60 * 1000);
    periodSql = sql<string>`to_char(${sql.raw(columnRef)} AT TIME ZONE 'UTC', 'YYYY-MM')`;
  }

  return { since, periodSql };
}
