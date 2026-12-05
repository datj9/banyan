import { Controller, Get, Inject, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { asc } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import { claimCategories, costCenters, perDiemRates } from '@/db/schema';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';

/**
 * Read-only reference data needed by any authenticated user (employee, manager,
 * finance, director, hr, system_admin) to fill in reimbursement claims and
 * other org-wide forms. Mutations stay on the admin/* endpoints.
 */
@ApiTags('lookups')
@ApiBearerAuth()
@Controller('lookups')
@UseGuards(JwtAuthGuard)
export class LookupsController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get('cost-centers')
  async listCostCenters() {
    const rows = await this.db.select().from(costCenters).orderBy(asc(costCenters.name));
    return { costCenters: rows };
  }

  @Get('claim-categories')
  async listClaimCategories() {
    const rows = await this.db
      .select()
      .from(claimCategories)
      .orderBy(asc(claimCategories.sortOrder), asc(claimCategories.nameEn));
    return { categories: rows };
  }

  @Get('per-diem-rates')
  async listPerDiemRates() {
    const rows = await this.db.select().from(perDiemRates).orderBy(asc(perDiemRates.kind));
    return { rates: rows };
  }
}
