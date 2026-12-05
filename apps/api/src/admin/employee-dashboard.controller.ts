import { Controller, Get, Query, UseGuards, Inject } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { and, avg, asc, count, desc, eq, gte, inArray, lte } from 'drizzle-orm';
import { z } from 'zod';
import { DB, type Db } from '@/db/db.module';
import { employees, leaveBalances, costCenters } from '@/db/schema';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import { Roles } from '@/hr/roles.decorator';
import { RequiresRoute } from '@/permissions/requires-route.decorator';
import { RoutePermissionGuard } from '@/permissions/route-permission.guard';
import type { EmployeeDashboardDto } from '@/hr/dto';

const dashboardQuerySchema = z
  .object({
    country: z.string().max(10).optional(),
    costCenter: z.string().max(100).optional(),
  })
  .strict();

type DashboardFilters = z.infer<typeof dashboardQuerySchema>;

/** Transaction handle type inferred from the Drizzle db instance. */
type DbTx = Parameters<Db['transaction']>[0] extends (tx: infer T) => unknown ? T : never;

@ApiTags('admin/employees')
@ApiBearerAuth()
@RequiresRoute('admin.employees')
@Controller('admin/employees')
@UseGuards(JwtAuthGuard, RolesGuard, RoutePermissionGuard)
export class EmployeeDashboardController {
  constructor(@Inject(DB) private readonly db: Db) {}

  /**
   * Returns the sorted list of active cost center names for use in dashboard filter dropdowns.
   * Exposed here (under admin.employees route permission) so dashboard users can populate
   * the cost-center filter without needing the separate admin.costCenters permission.
   */
  @Get('cost-center-names')
  @Roles('hr', 'system_admin', 'finance')
  async costCenterNames(): Promise<{ costCenterNames: string[] }> {
    const rows = await this.db
      .select({ name: costCenters.name })
      .from(costCenters)
      .where(eq(costCenters.active, true))
      .orderBy(asc(costCenters.name));
    return { costCenterNames: rows.map((r) => r.name) };
  }

  @Get('dashboard')
  @Roles('hr', 'system_admin')
  async dashboard(
    @Query() rawQuery: Record<string, string>,
  ): Promise<{ dashboard: EmployeeDashboardDto }> {
    const filters = dashboardQuerySchema.parse(rawQuery);
    const result = await this.db.transaction(
      async (tx) => {
        const [headcount, probationWatchlist, contractEndingSoon, leaveUsage] = await Promise.all([
          this.buildHeadcount(tx, filters),
          this.buildProbationWatchlist(tx, filters),
          this.buildContractEndingSoon(tx, filters),
          this.buildLeaveUsage(tx, filters),
        ]);

        return {
          headcount,
          probationWatchlist,
          contractEndingSoon,
          leaveUsage,
          upcomingBirthdays: null, // birth_date not in schema — deferred
        } satisfies EmployeeDashboardDto;
      },
      { isolationLevel: 'repeatable read' },
    );

    return { dashboard: result };
  }

  private buildEmployeeConditions(filters: DashboardFilters): ReturnType<typeof eq>[] {
    const conditions: ReturnType<typeof eq>[] = [eq(employees.active, true)];
    if (filters.country) conditions.push(eq(employees.countryCode, filters.country));
    if (filters.costCenter) conditions.push(eq(costCenters.name, filters.costCenter));
    return conditions;
  }

  private async buildHeadcount(
    tx: DbTx,
    filters: DashboardFilters,
  ): Promise<EmployeeDashboardDto['headcount']> {
    const needsCostCenterJoin = Boolean(filters.costCenter);
    const baseQuery = needsCostCenterJoin
      ? tx
          .select({ n: count() })
          .from(employees)
          .leftJoin(costCenters, eq(costCenters.id, employees.costCenterId))
          .where(and(...this.buildEmployeeConditions(filters)))
      : tx.select({ n: count() }).from(employees).where(eq(employees.active, true));
    const [totalRow] = await baseQuery;

    const conditions = this.buildEmployeeConditions(filters);
    const byCountryRows = needsCostCenterJoin
      ? await tx
          .select({ countryCode: employees.countryCode, n: count() })
          .from(employees)
          .leftJoin(costCenters, eq(costCenters.id, employees.costCenterId))
          .where(and(...conditions))
          .groupBy(employees.countryCode)
          .orderBy(desc(count()))
      : await tx
          .select({ countryCode: employees.countryCode, n: count() })
          .from(employees)
          .where(and(...conditions))
          .groupBy(employees.countryCode)
          .orderBy(desc(count()));

    const byStatusRows = needsCostCenterJoin
      ? await tx
          .select({ status: employees.employmentStatus, n: count() })
          .from(employees)
          .leftJoin(costCenters, eq(costCenters.id, employees.costCenterId))
          .where(and(...conditions))
          .groupBy(employees.employmentStatus)
          .orderBy(desc(count()))
      : await tx
          .select({ status: employees.employmentStatus, n: count() })
          .from(employees)
          .where(and(...conditions))
          .groupBy(employees.employmentStatus)
          .orderBy(desc(count()));

    return {
      total: totalRow?.n ?? 0,
      byCountry: byCountryRows.map((r) => ({ countryCode: r.countryCode, count: r.n })),
      byStatus: byStatusRows.map((r) => ({ status: r.status, count: r.n })),
    };
  }

  private async buildProbationWatchlist(
    tx: DbTx,
    filters: DashboardFilters,
  ): Promise<EmployeeDashboardDto['probationWatchlist']> {
    const now = new Date();
    const thirtyDaysLater = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
    const needsCostCenterJoin = Boolean(filters.costCenter);
    const conditions: ReturnType<typeof eq>[] = [
      eq(employees.active, true),
      gte(employees.probationEndDate, now),
      lte(employees.probationEndDate, thirtyDaysLater),
    ];
    if (filters.country) conditions.push(eq(employees.countryCode, filters.country));
    if (filters.costCenter) conditions.push(eq(costCenters.name, filters.costCenter));

    const baseSelect = {
      id: employees.id,
      fullName: employees.fullName,
      countryCode: employees.countryCode,
      jobGrade: employees.jobGrade,
      probationEndDate: employees.probationEndDate,
    };
    const rows = needsCostCenterJoin
      ? await tx
          .select(baseSelect)
          .from(employees)
          .leftJoin(costCenters, eq(costCenters.id, employees.costCenterId))
          .where(and(...conditions))
          .orderBy(employees.probationEndDate)
      : await tx
          .select(baseSelect)
          .from(employees)
          .where(and(...conditions))
          .orderBy(employees.probationEndDate);

    return rows
      .filter((r): r is typeof r & { probationEndDate: Date } => r.probationEndDate !== null)
      .map((r) => ({
        id: r.id,
        fullName: r.fullName,
        countryCode: r.countryCode,
        jobGrade: r.jobGrade,
        probationEndDate: r.probationEndDate.toISOString().slice(0, 10),
      }));
  }

  /**
   * Active employees on a fixed-term arrangement (contract_1..contract_5,
   * internship) whose separationDate falls within the next 60 days. Permanent
   * and probation employees are excluded — probation has its own watchlist.
   */
  private async buildContractEndingSoon(
    tx: DbTx,
    filters: DashboardFilters,
  ): Promise<EmployeeDashboardDto['contractEndingSoon']> {
    const CONTRACT_STATUSES = [
      'contract_1',
      'contract_2',
      'contract_3',
      'contract_4',
      'contract_5',
      'internship',
    ] as const;
    const now = new Date();
    const sixtyDaysLater = new Date(now.getTime() + 60 * 24 * 60 * 60 * 1000);
    const needsCostCenterJoin = Boolean(filters.costCenter);
    const conditions: ReturnType<typeof eq>[] = [
      eq(employees.active, true),
      inArray(employees.employmentStatus, [...CONTRACT_STATUSES]),
      gte(employees.separationDate, now),
      lte(employees.separationDate, sixtyDaysLater),
    ];
    if (filters.country) conditions.push(eq(employees.countryCode, filters.country));
    if (filters.costCenter) conditions.push(eq(costCenters.name, filters.costCenter));

    const baseSelect = {
      id: employees.id,
      fullName: employees.fullName,
      countryCode: employees.countryCode,
      jobGrade: employees.jobGrade,
      employmentStatus: employees.employmentStatus,
      separationDate: employees.separationDate,
    };
    const rows = needsCostCenterJoin
      ? await tx
          .select(baseSelect)
          .from(employees)
          .leftJoin(costCenters, eq(costCenters.id, employees.costCenterId))
          .where(and(...conditions))
          .orderBy(employees.separationDate)
      : await tx
          .select(baseSelect)
          .from(employees)
          .where(and(...conditions))
          .orderBy(employees.separationDate);

    return rows
      .filter((r): r is typeof r & { separationDate: Date } => r.separationDate !== null)
      .map((r) => ({
        id: r.id,
        fullName: r.fullName,
        countryCode: r.countryCode,
        jobGrade: r.jobGrade,
        employmentStatus: r.employmentStatus,
        separationDate: r.separationDate.toISOString().slice(0, 10),
      }));
  }

  private async buildLeaveUsage(
    tx: DbTx,
    filters: DashboardFilters,
  ): Promise<EmployeeDashboardDto['leaveUsage']> {
    // TODO: leaveBalances.year uses server wall-clock; tenant timezone follow-up needed
    const year = new Date().getFullYear();
    const needsCostCenterJoin = Boolean(filters.costCenter);
    const leaveConditions: ReturnType<typeof eq>[] = [
      eq(leaveBalances.year, year),
      eq(leaveBalances.leaveType, 'annual'),
      eq(employees.active, true),
    ];
    if (filters.country) leaveConditions.push(eq(employees.countryCode, filters.country));
    if (filters.costCenter) leaveConditions.push(eq(costCenters.name, filters.costCenter));

    // Per-country average annual leave used
    const byCountryRows = needsCostCenterJoin
      ? await tx
          .select({ countryCode: employees.countryCode, avgUsed: avg(leaveBalances.used) })
          .from(leaveBalances)
          .innerJoin(employees, eq(leaveBalances.employeeId, employees.id))
          .leftJoin(costCenters, eq(costCenters.id, employees.costCenterId))
          .where(and(...leaveConditions))
          .groupBy(employees.countryCode)
          .orderBy(employees.countryCode)
      : await tx
          .select({ countryCode: employees.countryCode, avgUsed: avg(leaveBalances.used) })
          .from(leaveBalances)
          .innerJoin(employees, eq(leaveBalances.employeeId, employees.id))
          .where(and(...leaveConditions))
          .groupBy(employees.countryCode)
          .orderBy(employees.countryCode);

    // Top-5 highest annual leave used — expose only name, grade, days (no PII)
    const top5Rows = needsCostCenterJoin
      ? await tx
          .select({
            fullName: employees.fullName,
            jobGrade: employees.jobGrade,
            usedDays: leaveBalances.used,
          })
          .from(leaveBalances)
          .innerJoin(employees, eq(leaveBalances.employeeId, employees.id))
          .leftJoin(costCenters, eq(costCenters.id, employees.costCenterId))
          .where(and(...leaveConditions))
          .orderBy(desc(leaveBalances.used))
          .limit(5)
      : await tx
          .select({
            fullName: employees.fullName,
            jobGrade: employees.jobGrade,
            usedDays: leaveBalances.used,
          })
          .from(leaveBalances)
          .innerJoin(employees, eq(leaveBalances.employeeId, employees.id))
          .where(and(...leaveConditions))
          .orderBy(desc(leaveBalances.used))
          .limit(5);

    return {
      year,
      byCountry: byCountryRows.map((r) => {
        const v = parseFloat(r.avgUsed ?? '0');
        return { countryCode: r.countryCode, avgUsedDays: Number.isFinite(v) ? v : 0 };
      }),
      top5: top5Rows.map((r) => {
        const v = parseFloat(String(r.usedDays ?? '0'));
        return { fullName: r.fullName, jobGrade: r.jobGrade, usedDays: Number.isFinite(v) ? v : 0 };
      }),
    };
  }
}
