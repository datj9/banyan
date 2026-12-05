/**
 * Leave request report service (HR-11).
 *
 * Queries leave_requests joined to employees + cost_centers with optional
 * filters. Days are computed from start/end date + day-portion fields stored
 * at request-creation time. Max 5 000 rows per query.
 *
 * NOTE: Holiday-aware day counts will be available post HR-9 merge via
 * requestedDaysExcludingHolidays(). A CSV footnote documents this gap.
 */
import { Injectable, Inject } from '@nestjs/common';
import { and, gte, lte, eq, sql } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import { leaveRequests, employees, costCenters } from '@/db/schema';

/**
 * Prevent CSV formula injection by prepending a single-quote to cells whose
 * first character would be interpreted as a formula by spreadsheet software.
 * Must run BEFORE the comma/quote check so the quote-wrapping still applies
 * when the sanitised value itself contains commas or double-quotes.
 */
export function sanitiseCsvCell(v: string | number | null): string {
  const s = String(v ?? '');
  const sanitised = /^[=+\-@]/.test(s) ? `'${s}` : s;
  if (sanitised.includes(',') || sanitised.includes('"') || sanitised.includes('\n')) {
    return `"${sanitised.replace(/"/g, '""')}"`;
  }
  return sanitised;
}

export interface LeaveReportFilters {
  startDate?: string;
  endDate?: string;
  leaveType?: string;
  status?: string;
  countryCode?: string;
  employeeId?: string;
}

export interface LeaveReportRow {
  id: string;
  employeeCode: string;
  fullName: string;
  country: string;
  costCenter: string | null;
  leaveType: string;
  startDate: string;
  endDate: string;
  /** Summary of day portions: e.g. "full / first_half" */
  dayPortionSummary: string;
  /** Weekday count between startDate and endDate, adjusted for portions. */
  days: number;
  status: string;
  submittedAt: string;
}

export interface LeaveReportResult {
  rows: LeaveReportRow[];
  hasMore: boolean;
  summary: {
    total: number;
    totalDaysApproved: number;
    byType: Record<string, number>;
  };
}

const MAX_ROWS = 5_000;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Compute effective weekday count from stored start/end date + portion columns.
 * Excludes weekends. Holiday exclusion is pending HR-9.
 */
function computeWeekdays(
  startDate: Date,
  endDate: Date,
  startDayPortion: string | null,
  endDayPortion: string | null,
  dayPortion: string,
): number {
  const start = new Date(startDate);
  start.setUTCHours(0, 0, 0, 0);
  const end = new Date(endDate);
  end.setUTCHours(0, 0, 0, 0);

  const isSingleDay = start.getTime() === end.getTime();

  let count = 0;
  const cursor = new Date(start);
  while (cursor.getTime() <= end.getTime()) {
    const dow = cursor.getUTCDay();
    if (dow !== 0 && dow !== 6) {
      const isStart = cursor.getTime() === start.getTime();
      const isEnd = cursor.getTime() === end.getTime();
      let weight = 1;

      if (isSingleDay) {
        const portion = startDayPortion ?? dayPortion;
        weight = portion === 'full' ? 1 : 0.5;
      } else if (isStart && startDayPortion && startDayPortion !== 'full') {
        weight = 0.5;
      } else if (isEnd && endDayPortion && endDayPortion !== 'full') {
        weight = 0.5;
      }

      count += weight;
    }
    cursor.setTime(cursor.getTime() + MS_PER_DAY);
  }
  return count;
}

@Injectable()
export class LeaveReportService {
  constructor(@Inject(DB) private readonly db: Db) {}

  async query(filters: LeaveReportFilters): Promise<LeaveReportResult> {
    const conditions: ReturnType<typeof eq>[] = [];

    if (filters.startDate) {
      // Overlap predicate: request must end on or after filter.startDate
      conditions.push(gte(leaveRequests.endDate, new Date(filters.startDate)));
    }
    if (filters.endDate) {
      // Overlap predicate: request must start on or before filter.endDate
      conditions.push(lte(leaveRequests.startDate, new Date(filters.endDate)));
    }
    if (filters.leaveType) {
      conditions.push(eq(leaveRequests.leaveType, filters.leaveType));
    }
    if (filters.status) {
      conditions.push(eq(leaveRequests.status, filters.status));
    }
    if (filters.countryCode) {
      conditions.push(eq(employees.countryCode, filters.countryCode));
    }
    if (filters.employeeId) {
      conditions.push(eq(leaveRequests.employeeId, filters.employeeId));
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const rawRows = await this.db
      .select({
        id: leaveRequests.id,
        employeeCode: employees.employeeCode,
        fullName: employees.fullName,
        country: employees.countryCode,
        costCenterName: costCenters.name,
        leaveType: leaveRequests.leaveType,
        startDate: leaveRequests.startDate,
        endDate: leaveRequests.endDate,
        startDayPortion: leaveRequests.startDayPortion,
        endDayPortion: leaveRequests.endDayPortion,
        dayPortion: leaveRequests.dayPortion,
        status: leaveRequests.status,
        submittedAt: leaveRequests.submittedAt,
      })
      .from(leaveRequests)
      .innerJoin(employees, eq(leaveRequests.employeeId, employees.id))
      .leftJoin(costCenters, eq(employees.costCenterId, costCenters.id))
      .where(whereClause)
      .orderBy(sql`${leaveRequests.submittedAt} desc`)
      .limit(MAX_ROWS + 1);

    const hasMore = rawRows.length > MAX_ROWS;
    const sliced = hasMore ? rawRows.slice(0, MAX_ROWS) : rawRows;

    const rows: LeaveReportRow[] = sliced.map((r) => {
      const days = computeWeekdays(
        r.startDate,
        r.endDate,
        r.startDayPortion,
        r.endDayPortion,
        r.dayPortion,
      );

      const dayPortionSummary =
        r.startDayPortion || r.endDayPortion
          ? [r.startDayPortion ?? 'full', r.endDayPortion ?? 'full'].join(' / ')
          : r.dayPortion;

      return {
        id: r.id,
        employeeCode: r.employeeCode,
        fullName: r.fullName,
        country: r.country,
        costCenter: r.costCenterName ?? null,
        leaveType: r.leaveType,
        startDate: r.startDate.toISOString().slice(0, 10),
        endDate: r.endDate.toISOString().slice(0, 10),
        dayPortionSummary,
        days,
        status: r.status,
        submittedAt: r.submittedAt.toISOString(),
      };
    });

    const totalDaysApproved = rows
      .filter((r) => r.status === 'approved')
      .reduce((s, r) => s + r.days, 0);

    const byType: Record<string, number> = {};
    for (const r of rows.filter((row) => row.status === 'approved')) {
      byType[r.leaveType] = (byType[r.leaveType] ?? 0) + r.days;
    }

    return {
      rows,
      hasMore,
      summary: {
        total: rows.length,
        totalDaysApproved,
        byType,
      },
    };
  }

  buildCsv(rows: LeaveReportRow[]): string {
    const note =
      '# NOTE: Day counts exclude weekends but not public holidays (holiday exclusion pending HR-9)';
    const header =
      'employeeCode,fullName,country,costCenter,leaveType,startDate,endDate,dayPortionSummary,days,status,submittedAt';
    const dataRows = rows.map((r) =>
      [
        r.employeeCode,
        r.fullName,
        r.country,
        r.costCenter,
        r.leaveType,
        r.startDate,
        r.endDate,
        r.dayPortionSummary,
        r.days,
        r.status,
        r.submittedAt,
      ]
        .map(sanitiseCsvCell)
        .join(','),
    );

    return [note, header, ...dataRows].join('\n');
  }
}
