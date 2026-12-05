import { Injectable, Inject } from '@nestjs/common';
import { and, eq, between, asc } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import { publicHolidays } from '@/db/schema';
import { toDateStr } from '@/hr/leave-accrual';

@Injectable()
export class HolidaysService {
  constructor(@Inject(DB) private readonly db: Db) {}

  /**
   * Returns public holidays with YYYY-MM-DD dates and names for the given
   * country in the inclusive date range [from, to]. Both bounds are
   * YYYY-MM-DD strings. Returns [] when no holidays have been configured for
   * the country.
   */
  async listHolidays(
    countryCode: string,
    from: string,
    to: string,
  ): Promise<Array<{ date: string; name: string }>> {
    if (!countryCode) return [];

    const rows = await this.db
      .select({ date: publicHolidays.date, name: publicHolidays.name })
      .from(publicHolidays)
      .where(
        and(eq(publicHolidays.countryCode, countryCode), between(publicHolidays.date, from, to)),
      )
      .orderBy(asc(publicHolidays.date));

    return rows
      .filter((r) => r.date !== null)
      .map((r) => ({ date: toDateStr(new Date(r.date)), name: r.name }));
  }

  /**
   * Returns an array of YYYY-MM-DD strings for the given country in the
   * inclusive date range [from, to]. Both bounds are YYYY-MM-DD strings.
   * Returns [] when no holidays have been configured for the country.
   */
  async listDates(countryCode: string, from: string, to: string): Promise<string[]> {
    if (!countryCode) return [];

    const holidays = await this.listHolidays(countryCode, from, to);
    return holidays.map((h) => h.date);
  }

  /**
   * Returns a ReadonlySet of YYYY-MM-DD strings for use in requestedDays().
   * Loads all holidays for the given calendar year.
   * Returns an empty set when no country code is supplied.
   */
  async holidaySetForYear(
    countryCode: string | null | undefined,
    year: number,
  ): Promise<ReadonlySet<string>> {
    if (!countryCode) return new Set();

    const from = `${year}-01-01`;
    const to = `${year}-12-31`;
    const dates = await this.listDates(countryCode, from, to);
    return new Set(dates);
  }

  /**
   * Returns a ReadonlySet of YYYY-MM-DD strings covering the full span from
   * startDate to endDate (inclusive). Handles cross-year leaves correctly.
   * Returns an empty set when no country code is supplied.
   */
  async holidaySetForSpan(
    countryCode: string | null | undefined,
    startDate: Date,
    endDate: Date,
  ): Promise<ReadonlySet<string>> {
    if (!countryCode) return new Set();

    const from = toDateStr(startDate);
    const to = toDateStr(endDate);
    const dates = await this.listDates(countryCode, from, to);
    return new Set(dates);
  }
}
