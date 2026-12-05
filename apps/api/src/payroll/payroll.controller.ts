import { Controller, Get, Inject, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { asc, eq } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import { countries } from '@/db/schema';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';

// Lightweight read-only endpoints owned by Lane 0 so the invite UI can
// populate a country dropdown before Lane D ships the full admin module.

@ApiTags('payroll')
@ApiBearerAuth()
@Controller('payroll')
@UseGuards(JwtAuthGuard)
export class PayrollController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get('countries')
  async listCountries() {
    const rows = await this.db
      .select({
        code: countries.code,
        name: countries.name,
        currency: countries.currency,
        defaultProbationDays: countries.defaultProbationDays,
      })
      .from(countries)
      .where(eq(countries.active, true))
      .orderBy(asc(countries.name));
    return { countries: rows };
  }
}
