import { Controller, Get, UseGuards, Inject } from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { eq } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import { candidates } from '@/db/schema';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import { Roles } from '@/hr/roles.decorator';
import { RoutePermissionGuard } from '@/permissions/route-permission.guard';
import { RequiresRoute } from '@/permissions/requires-route.decorator';

const STAGES = [
  'new',
  'interviewing',
  'offer_sent',
  'offer_accepted',
  'offer_declined',
  'hired',
  'rejected',
  'withdrawn',
] as const;
type Stage = (typeof STAGES)[number];

@ApiTags('admin/pipeline')
@ApiBearerAuth()
@RequiresRoute('admin.pipeline')
@Controller('admin/pipeline')
@UseGuards(JwtAuthGuard, RolesGuard, RoutePermissionGuard)
@Roles('hr', 'system_admin')
export class PipelineController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get('summary')
  async summary() {
    const counts = Object.fromEntries(STAGES.map((s) => [s, 0])) as Record<Stage, number>;

    await Promise.all(
      STAGES.map(async (stage) => {
        const rows = await this.db
          .select({ id: candidates.id })
          .from(candidates)
          .where(eq(candidates.stage, stage));
        counts[stage] = rows.length;
      }),
    );

    return counts;
  }
}
