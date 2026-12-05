# Migration Squash Evaluation

## Current State

- **Migration files**: 58 SQL files (0000_init.sql through 0057_calendar_sync_guests.sql)
- **Naming convention**: Zero-padded 4-digit prefix (e.g., `0000_*.sql`, `0057_*.sql`)
- **Migration tool**: Drizzle ORM migrator (`drizzle-orm/node-postgres/migrator`)
- **Meta files**: `meta/_journal.json` tracks applied migrations; snapshot files for schema history

## Risk Analysis

### Why Squashing Is Dangerous

1. **Breaks production rollout**: If production has already run individual migrations (e.g., up to 0030), squashing them into a single baseline file loses the ability to roll forward incrementally. The production database would either skip all the old migrations (breaking state) or need a full rebase.

2. **Erases audit trail**: Each migration file represents a discrete schema change. Squashing merges them, making it impossible to trace when and why specific columns, tables, or constraints were added.

3. **Coordination overhead**: Squashing requires all environments (dev, staging, production) to be synchronized at the exact same migration state before replacing history. Any drift causes corruption.

4. **No rollback path**: With individual migrations, you can roll back a single problematic change. A squashed baseline is all-or-nothing.

## Recommendation

**Do NOT squash existing migrations.**

The current 58 migrations represent the production schema evolution. Retain them as-is.

### When Squashing Could Be Considered (Future)

Only if ALL of these conditions are met:

1. A feature-freeze or schema-lock is enforced in production
2. All environments (staging, production, developer machines) are confirmed at the same migration version
3. The squashed baseline is tested in a fresh database to ensure it produces the same final schema
4. This is coordinated as a one-time event, not a recurring practice

## Alternative Approaches for CI Speed

### Option 1: pg snapshot for integration tests

Instead of running all 58 migrations per test, use a PostgreSQL snapshot:
- Run migrations once against a test database
- Snapshot the database state (`pg_dump` or Docker volume)
- Reset to snapshot before each test suite

This reduces test setup from ~seconds (58 migrations) to ~milliseconds (restore snapshot).

### Option 2: Partition integration tests

- Split integration tests by domain (e.g., `leave-integration`, `payroll-integration`, `recruitment-integration`)
- Each test suite only runs migrations relevant to that domain
- PRs that only touch `leave` don't need to run `payroll` migrations

### Option 3: Parallel migration runs

- If using Docker/Testcontainers, run migration in parallel with other setup steps
- Cache the migrated test database as a reusable image

## Conclusion

Retain the current migration files. Use database snapshots or test partitioning to speed up CI, not squashing.
