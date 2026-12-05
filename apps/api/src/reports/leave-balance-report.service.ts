/**
 * Leave balance snapshot report service (HR-11).
 *
 * Reads current-year leave_balances rows per (employee × leaveType).
 * Available = accrued + carriedIn − used. Max 5 000 rows.
 */
import { Injectable, Inject } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import { leaveBalances, employees, costCenters } from '@/db/schema';
import { sanitiseCsvCell } from '@/reports/leave-report.service';

export interface LeaveBalanceFilters {
  year?: number;
  leaveType?: string;
  countryCode?: string;
  employeeId?: string;
}

export interface LeaveBalanceReportRow {
  employeeCode: string;
  fullName: string;
  country: string;
  costCenter: string | null;
  leaveType: string;
  year: number;
  accrued: number;
  carriedIn: number;
  used: number;
  available: number;
}

export interface LeaveBalanceReportResult {
  rows: LeaveBalanceReportRow[];
  hasMore: boolean;
}

const MAX_ROWS = 5_000;

@Injectable()
export class LeaveBalanceReportService {
  constructor(@Inject(DB) private readonly db: Db) {}

  async query(filters: LeaveBalanceFilters): Promise<LeaveBalanceReportResult> {
    const targetYear = filters.year ?? new Date().getUTCFullYear();
    const conditions: ReturnType<typeof eq>[] = [eq(leaveBalances.year, targetYear)];

    if (filters.leaveType) {
      conditions.push(eq(leaveBalances.leaveType, filters.leaveType));
    }
    if (filters.countryCode) {
      conditions.push(eq(employees.countryCode, filters.countryCode));
    }
    if (filters.employeeId) {
      conditions.push(eq(leaveBalances.employeeId, filters.employeeId));
    }

    const rawRows = await this.db
      .select({
        employeeCode: employees.employeeCode,
        fullName: employees.fullName,
        country: employees.countryCode,
        costCenterName: costCenters.name,
        leaveType: leaveBalances.leaveType,
        year: leaveBalances.year,
        accrued: leaveBalances.accrued,
        carriedIn: leaveBalances.carriedIn,
        used: leaveBalances.used,
      })
      .from(leaveBalances)
      .innerJoin(employees, eq(leaveBalances.employeeId, employees.id))
      .leftJoin(costCenters, eq(employees.costCenterId, costCenters.id))
      .where(and(...conditions))
      .orderBy(employees.fullName, leaveBalances.leaveType)
      .limit(MAX_ROWS + 1);

    const hasMore = rawRows.length > MAX_ROWS;
    const sliced = hasMore ? rawRows.slice(0, MAX_ROWS) : rawRows;

    const rows: LeaveBalanceReportRow[] = sliced.map((r) => {
      const accrued = Number(r.accrued);
      const carriedIn = Number(r.carriedIn);
      const used = Number(r.used);

      return {
        employeeCode: r.employeeCode,
        fullName: r.fullName,
        country: r.country,
        costCenter: r.costCenterName ?? null,
        leaveType: r.leaveType,
        year: r.year,
        accrued,
        carriedIn,
        used,
        available: accrued + carriedIn - used,
      };
    });

    return { rows, hasMore };
  }

  buildCsv(rows: LeaveBalanceReportRow[]): string {
    const header =
      'employeeCode,fullName,country,costCenter,leaveType,year,accrued,carriedIn,used,available';
    const dataRows = rows.map((r) =>
      [
        r.employeeCode,
        r.fullName,
        r.country,
        r.costCenter,
        r.leaveType,
        r.year,
        r.accrued,
        r.carriedIn,
        r.used,
        r.available,
      ]
        .map(sanitiseCsvCell)
        .join(','),
    );

    return [header, ...dataRows].join('\n');
  }
}
