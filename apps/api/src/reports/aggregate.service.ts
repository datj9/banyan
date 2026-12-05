import { Injectable, Inject } from '@nestjs/common';
import { desc, eq, and, gte, lte } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import { reimbursementClaims, employees, costCenters } from '@/db/schema';

export interface CategoryTotal {
  category: string;
  total: number;
  count: number;
}
export interface EmployeeTotal {
  employeeId: string;
  fullName: string;
  total: number;
  count: number;
}
export interface ClaimAggregation {
  period: string;
  totalApprovedAmount: number;
  totalApprovedCount: number;
  totalAllCount: number;
  approvalRate: number;
  flagged: number;
  byCategory: CategoryTotal[];
  topSpenders: EmployeeTotal[];
  claims: Array<{
    id: string;
    employeeId: string;
    employeeName: string;
    vendor: string | null;
    claimDate: string | null;
    amount: number;
    currency: string;
    category: string;
    status: string;
    requiresReview: boolean;
    payoutAmount: string | null;
    payoutCurrency: string | null;
  }>;
}

@Injectable()
export class AggregateService {
  constructor(@Inject(DB) private readonly db: Db) {}

  /**
   * Monthly aggregation for a specific YYYY-MM period.
   * Optionally filter by cost center name.
   */
  async monthly(month: string, costCenter?: string): Promise<ClaimAggregation> {
    const baseConditions = [eq(reimbursementClaims.month, month)];
    if (costCenter) {
      baseConditions.push(eq(costCenters.name, costCenter));
    }
    const whereClause = baseConditions.length > 1 ? and(...baseConditions) : baseConditions[0];

    const allClaims = await this.db
      .select({
        id: reimbursementClaims.id,
        employeeId: reimbursementClaims.employeeId,
        employeeName: employees.fullName,
        vendor: reimbursementClaims.vendor,
        claimDate: reimbursementClaims.claimDate,
        amount: reimbursementClaims.amountIdr,
        currency: reimbursementClaims.currency,
        category: reimbursementClaims.category,
        status: reimbursementClaims.status,
        requiresReview: reimbursementClaims.requiresReview,
        payoutAmount: reimbursementClaims.payoutAmount,
        payoutCurrency: reimbursementClaims.payoutCurrency,
      })
      .from(reimbursementClaims)
      .innerJoin(employees, eq(reimbursementClaims.employeeId, employees.id))
      .leftJoin(costCenters, eq(costCenters.id, reimbursementClaims.costCenterId))
      .where(whereClause)
      .orderBy(desc(reimbursementClaims.submittedAt));

    return this.buildAggregation(month, allClaims);
  }

  /**
   * Yearly aggregation for a specific YYYY year.
   * Filters claims by claimDate between Jan 1 and Dec 31 of the given year.
   * Optionally filter by cost center name.
   */
  async yearly(year: string, costCenter?: string): Promise<ClaimAggregation> {
    const startDate = `${year}-01-01`;
    const endDate = `${year}-12-31`;

    const baseConditions = [
      gte(reimbursementClaims.claimDate, startDate),
      lte(reimbursementClaims.claimDate, endDate),
    ];
    if (costCenter) {
      baseConditions.push(eq(costCenters.name, costCenter));
    }
    const whereClause = baseConditions.length > 1 ? and(...baseConditions) : baseConditions[0];

    const allClaims = await this.db
      .select({
        id: reimbursementClaims.id,
        employeeId: reimbursementClaims.employeeId,
        employeeName: employees.fullName,
        vendor: reimbursementClaims.vendor,
        claimDate: reimbursementClaims.claimDate,
        amount: reimbursementClaims.amountIdr,
        currency: reimbursementClaims.currency,
        category: reimbursementClaims.category,
        status: reimbursementClaims.status,
        requiresReview: reimbursementClaims.requiresReview,
        payoutAmount: reimbursementClaims.payoutAmount,
        payoutCurrency: reimbursementClaims.payoutCurrency,
      })
      .from(reimbursementClaims)
      .innerJoin(employees, eq(reimbursementClaims.employeeId, employees.id))
      .leftJoin(costCenters, eq(costCenters.id, reimbursementClaims.costCenterId))
      .where(whereClause)
      .orderBy(desc(reimbursementClaims.submittedAt));

    return this.buildAggregation(year, allClaims);
  }

  private buildAggregation(
    period: string,
    allClaims: Array<{
      id: string;
      employeeId: string;
      employeeName: string;
      vendor: string | null;
      claimDate: string | null;
      // numeric(14,2) → string from Drizzle. Sum sites Number()-cast.
      amount: string;
      currency: string;
      category: string;
      status: string;
      requiresReview: boolean;
      payoutAmount: string | null;
      payoutCurrency: string | null;
    }>,
  ): ClaimAggregation {
    const approved = allClaims.filter((c) => c.status === 'approved');

    const byCategoryMap = new Map<string, { total: number; count: number }>();
    for (const c of approved) {
      const prev = byCategoryMap.get(c.category) ?? { total: 0, count: 0 };
      byCategoryMap.set(c.category, {
        total: prev.total + Number(c.amount),
        count: prev.count + 1,
      });
    }
    const byCategory: CategoryTotal[] = Array.from(byCategoryMap.entries())
      .map(([category, v]) => ({ category, ...v }))
      .sort((a, b) => b.total - a.total);

    const byEmployeeMap = new Map<string, { name: string; total: number; count: number }>();
    for (const c of approved) {
      const prev = byEmployeeMap.get(c.employeeId) ?? { name: c.employeeName, total: 0, count: 0 };
      byEmployeeMap.set(c.employeeId, {
        name: c.employeeName,
        total: prev.total + Number(c.amount),
        count: prev.count + 1,
      });
    }
    const topSpenders: EmployeeTotal[] = Array.from(byEmployeeMap.entries())
      .map(([employeeId, v]) => ({ employeeId, fullName: v.name, total: v.total, count: v.count }))
      .sort((a, b) => b.total - a.total)
      .slice(0, 5);

    const totalApprovedAmount = approved.reduce((s, c) => s + Number(c.amount), 0);
    const flagged = allClaims.filter((c) => c.requiresReview || c.status === 'rejected').length;
    const approvalRate = allClaims.length === 0 ? 0 : (approved.length / allClaims.length) * 100;

    return {
      period,
      totalApprovedAmount,
      totalApprovedCount: approved.length,
      totalAllCount: allClaims.length,
      approvalRate,
      flagged,
      byCategory,
      topSpenders,
      claims: allClaims.map((c) => ({
        ...c,
        amount: Number(c.amount),
        claimDate: c.claimDate as string | null,
        payoutAmount: c.payoutAmount,
        payoutCurrency: c.payoutCurrency,
      })),
    };
  }
}
