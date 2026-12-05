import { Logger } from '@nestjs/common';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { publicHolidays } from '@/db/schema';
import { ALL_HOLIDAYS } from '@/hr/holidays/seed-holidays';

const logger = new Logger('SeedPublicHolidays');

type Db = NodePgDatabase;

/**
 * Idempotent seeder for public_holidays. Uses onConflictDoNothing so repeated
 * runs are safe — keyed on (country_code, date) unique constraint.
 */
export async function seedPublicHolidays(db: Db): Promise<void> {
  const rows = ALL_HOLIDAYS.map((row) => ({
    countryCode: row.countryCode,
    date: row.date,
    name: row.name,
  }));

  await db
    .insert(publicHolidays)
    .values(rows)
    .onConflictDoNothing({ target: [publicHolidays.countryCode, publicHolidays.date] });

  logger.log(`public holidays seed complete (${rows.length} rows attempted, duplicates ignored)`);
}
