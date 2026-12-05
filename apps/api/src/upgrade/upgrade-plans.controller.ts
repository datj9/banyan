import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiTags } from '@nestjs/swagger';
import { IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';
import { Type } from 'class-transformer';
import type { Request } from 'express';
import { count, desc, eq, sql } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import { upgradePlanFeedback, upgradePlans, userFeedback } from '@/db/schema';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import { Roles, type AppRole } from '@/hr/roles.decorator';
import { LlmService } from '@/llm/llm.service';
import { UpgradePlansService, type UpgradePatch } from '@/upgrade/upgrade-plans.service';
import { GithubMrService } from '@/upgrade/github-mr.service';

interface AuthedRequest extends Request {
  user: { id: string; email: string; role: AppRole };
}

const ALLOWED_STATUSES = ['draft', 'confirmed', 'applied', 'archived'] as const;
type PlanStatus = (typeof ALLOWED_STATUSES)[number];

class ListQueryDto {
  @ApiProperty({ required: false, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiProperty({ required: false, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;

  @ApiProperty({ required: false, enum: ALLOWED_STATUSES })
  @IsOptional()
  @IsIn(ALLOWED_STATUSES as unknown as string[])
  status?: PlanStatus;
}

class PatchPlanDto {
  @ApiProperty({ required: false, minLength: 3, maxLength: 200 })
  @IsOptional()
  @IsString()
  @MinLength(3)
  @MaxLength(200)
  title?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(50_000)
  planMd?: string;

  @ApiProperty({ required: false, enum: ALLOWED_STATUSES })
  @IsOptional()
  @IsIn(ALLOWED_STATUSES as unknown as string[])
  status?: PlanStatus;
}

const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;
const MAX_DRAFT_INPUT_ITEMS = 50;

@ApiTags('upgrade-plans')
@ApiBearerAuth()
@Controller('admin/upgrade-plans')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('hr', 'system_admin')
export class UpgradePlansController {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly plans: UpgradePlansService,
    private readonly llm: LlmService,
    private readonly mrs: GithubMrService,
  ) {}

  @Get()
  async list(@Query() q: ListQueryDto) {
    const { page, pageSize, offset } = paginate(q);
    const where = q.status ? eq(upgradePlans.status, q.status) : undefined;
    const rows = await this.db
      .select({
        id: upgradePlans.id,
        title: upgradePlans.title,
        status: upgradePlans.status,
        llmModel: upgradePlans.llmModel,
        generatedAt: upgradePlans.generatedAt,
        confirmedAt: upgradePlans.confirmedAt,
        appliedAt: upgradePlans.appliedAt,
        hasPatch: sql<boolean>`(${upgradePlans.patchJson} IS NOT NULL)`,
      })
      .from(upgradePlans)
      .where(where)
      .orderBy(desc(upgradePlans.generatedAt))
      .limit(pageSize)
      .offset(offset);
    const totalRows = await this.db.select({ value: count() }).from(upgradePlans).where(where);
    return { items: rows, page, pageSize, total: totalRows[0]?.value ?? 0 };
  }

  @Get(':id')
  async detail(@Param('id') id: string) {
    const [plan] = await this.db
      .select()
      .from(upgradePlans)
      .where(eq(upgradePlans.id, id))
      .limit(1);
    if (!plan) throw new NotFoundException();
    const feedback = await this.db
      .select({
        id: userFeedback.id,
        title: userFeedback.title,
        body: userFeedback.body,
        submittedByEmail: userFeedback.submittedByEmail,
        submittedByRole: userFeedback.submittedByRole,
        submittedAt: userFeedback.submittedAt,
      })
      .from(upgradePlanFeedback)
      .innerJoin(userFeedback, eq(userFeedback.id, upgradePlanFeedback.feedbackId))
      .where(eq(upgradePlanFeedback.planId, id))
      .orderBy(desc(userFeedback.submittedAt));
    return { plan, feedback };
  }

  // POST /admin/upgrade-plans/draft
  // Reads all feedback rows currently flagged do_upgrade=true, asks the LLM
  // for a synthesized plan, persists the draft + the feedback links, and
  // clears the do_upgrade flag on those feedback rows so the same items
  // don't feed the next draft. The flag is the "to-do tray", a plan is the
  // "in-flight" state.
  @Post('draft')
  async draft(@Req() req: AuthedRequest) {
    const flagged = await this.db
      .select({
        id: userFeedback.id,
        title: userFeedback.title,
        body: userFeedback.body,
        submittedByRole: userFeedback.submittedByRole,
      })
      .from(userFeedback)
      .where(eq(userFeedback.doUpgrade, true))
      .orderBy(desc(userFeedback.submittedAt))
      .limit(MAX_DRAFT_INPUT_ITEMS);

    if (flagged.length === 0) {
      throw new BadRequestException(
        'No feedback is flagged for upgrade. Mark at least one item as "do_upgrade" before drafting.',
      );
    }

    const draft = await this.plans.draftPlan(flagged);
    const llmModel = await this.llm.modelName(false);

    const planRow = await this.db.transaction(async (tx) => {
      const [inserted] = await tx
        .insert(upgradePlans)
        .values({
          title: draft.title,
          planMd: draft.planMd,
          llmModel,
          generatedByUserId: req.user.id,
        })
        .returning();
      if (!inserted) throw new Error('insert returned no row');

      await tx
        .insert(upgradePlanFeedback)
        .values(flagged.map((f) => ({ planId: inserted.id, feedbackId: f.id })));

      // Clear the do_upgrade flag on attached items so the next draft
      // starts from a clean tray.
      await tx
        .update(userFeedback)
        .set({ doUpgrade: false })
        .where(eq(userFeedback.doUpgrade, true));

      return inserted;
    });

    return { plan: planRow, feedbackCount: flagged.length };
  }

  @Patch(':id')
  async patchPlan(@Param('id') id: string, @Body() dto: PatchPlanDto) {
    const [existing] = await this.db
      .select()
      .from(upgradePlans)
      .where(eq(upgradePlans.id, id))
      .limit(1);
    if (!existing) throw new NotFoundException();

    const update: Partial<typeof upgradePlans.$inferInsert> = {};
    if (dto.title !== undefined) update.title = dto.title.trim();
    if (dto.planMd !== undefined) update.planMd = dto.planMd;
    if (dto.status !== undefined) {
      assertTransition(existing.status as PlanStatus, dto.status);
      update.status = dto.status;
      if (dto.status === 'confirmed' && !existing.confirmedAt) {
        update.confirmedAt = new Date();
      }
      if (dto.status === 'applied' && !existing.appliedAt) {
        update.appliedAt = new Date();
      }
    }

    if (Object.keys(update).length === 0) {
      return { plan: existing };
    }

    const [updated] = await this.db
      .update(upgradePlans)
      .set(update)
      .where(eq(upgradePlans.id, id))
      .returning();
    return { plan: updated };
  }

  // Phase 3: produce a structured patch from a confirmed plan. The patch
  // is stored on the plan row but no MR is opened — the admin must
  // review the JSON before any code lands. Opening the MR via the GitHub
  // API is a deliberate follow-up PR (it needs PAT setup and careful
  // branch/auth handling).
  @Post(':id/generate-patch')
  async generatePatch(@Param('id') id: string) {
    const [plan] = await this.db
      .select()
      .from(upgradePlans)
      .where(eq(upgradePlans.id, id))
      .limit(1);
    if (!plan) throw new NotFoundException();
    if (plan.status !== 'confirmed') {
      throw new ConflictException(
        `Plan is "${plan.status}". Confirm the plan before generating a patch.`,
      );
    }

    // Two-pass: ask the LLM which files it needs to read, fetch them
    // from GitHub at HEAD of the base branch, then ask for the patch
    // with those files as context. Without this the LLM correctly
    // refuses to produce `update` edits because it can't generate full
    // new content blind.
    const { paths } = await this.plans.listNeededFiles(plan.planMd);
    const files = paths.length > 0 ? await this.mrs.fetchRepoFiles(paths) : [];
    const patch = await this.plans.generatePatch(plan.planMd, files);

    const [updated] = await this.db
      .update(upgradePlans)
      .set({ patchJson: patch, patchGeneratedAt: new Date() })
      .where(eq(upgradePlans.id, id))
      .returning();
    return { plan: updated };
  }

  // Phase 3 (full): take the stored patch and open a MR via the GitHub
  // Git Data API on a fresh branch. The PR is opened, NEVER merged — it
  // goes through normal human review and CI like any other change.
  @Post(':id/open-mr')
  async openMr(@Param('id') id: string) {
    const [plan] = await this.db
      .select()
      .from(upgradePlans)
      .where(eq(upgradePlans.id, id))
      .limit(1);
    if (!plan) throw new NotFoundException();
    if (plan.status !== 'confirmed') {
      throw new ConflictException(
        `Plan is "${plan.status}". Only a confirmed plan with a patch can open an MR.`,
      );
    }
    if (!plan.patchJson) {
      throw new ConflictException('Plan has no patch yet. Click "Generate patch" first.');
    }
    if (plan.mrUrl) {
      throw new ConflictException(`Plan already has an MR open: ${plan.mrUrl}`);
    }

    const opened = await this.mrs.openPrFromPatch({
      planId: plan.id,
      title: plan.title,
      bodyMd: plan.planMd,
      patch: plan.patchJson as UpgradePatch,
    });

    const [updated] = await this.db
      .update(upgradePlans)
      .set({
        mrUrl: opened.url,
        status: 'applied',
        appliedAt: new Date(),
      })
      .where(eq(upgradePlans.id, id))
      .returning();
    return { plan: updated, mr: opened };
  }
}

function paginate(q: ListQueryDto): { page: number; pageSize: number; offset: number } {
  const page = q.page && q.page > 0 ? q.page : 1;
  const pageSize = clampPageSize(q.pageSize);
  return { page, pageSize, offset: (page - 1) * pageSize };
}

function clampPageSize(value: number | undefined): number {
  if (!value || value < 1) return DEFAULT_PAGE_SIZE;
  if (value > MAX_PAGE_SIZE) return MAX_PAGE_SIZE;
  return value;
}

function assertTransition(from: PlanStatus, to: PlanStatus) {
  // Allowed transitions:
  //   draft → confirmed, draft → archived
  //   confirmed → draft (re-edit), confirmed → applied, confirmed → archived
  //   applied → archived
  //   archived → (terminal)
  const allowed: Record<PlanStatus, PlanStatus[]> = {
    draft: ['confirmed', 'archived'],
    confirmed: ['draft', 'applied', 'archived'],
    applied: ['archived'],
    archived: [],
  };
  if (from === to) return;
  if (!allowed[from].includes(to)) {
    throw new ConflictException(`cannot transition plan from "${from}" to "${to}"`);
  }
}
