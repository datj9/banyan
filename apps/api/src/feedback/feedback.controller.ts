import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Inject,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiTags } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { Type } from 'class-transformer';
import type { Request } from 'express';
import { count, desc, eq, inArray } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import { userFeedback } from '@/db/schema';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import { Roles, type AppRole } from '@/hr/roles.decorator';

interface AuthedRequest extends Request {
  user: { id: string; email: string; role: AppRole };
}

class CreateFeedbackDto {
  @ApiProperty({ minLength: 3, maxLength: 200 })
  @IsString()
  @MinLength(3)
  @MaxLength(200)
  title!: string;

  @ApiProperty({ minLength: 5, maxLength: 4000 })
  @IsString()
  @MinLength(5)
  @MaxLength(4000)
  body!: string;
}

class BulkUpgradeDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @IsUUID('4', { each: true })
  ids!: string[];

  @ApiProperty()
  @IsBoolean()
  doUpgrade!: boolean;
}

class ListQueryDto {
  // Query strings come in as strings; @Type coerces to number before
  // class-validator runs the @IsInt / @Min checks. Without this the
  // global ValidationPipe (transform: true) does not auto-convert
  // primitive query params to their declared TS type.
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

  @ApiProperty({ required: false, enum: ['true', 'false'] })
  @IsOptional()
  @IsString()
  doUpgrade?: string;
}

const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;

@ApiTags('feedback')
@ApiBearerAuth()
@Controller()
@UseGuards(JwtAuthGuard, RolesGuard)
export class FeedbackController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Post('feedback')
  async create(@Req() req: AuthedRequest, @Body() dto: CreateFeedbackDto) {
    const [row] = await this.db
      .insert(userFeedback)
      .values({
        submittedByUserId: req.user.id,
        submittedByEmail: req.user.email,
        submittedByRole: req.user.role,
        title: dto.title.trim(),
        body: dto.body.trim(),
      })
      .returning();
    return { feedback: row };
  }

  @Get('feedback/mine')
  async listMine(@Req() req: AuthedRequest, @Query() q: ListQueryDto) {
    const { page, pageSize, offset } = paginate(q);
    const rows = await this.db
      .select()
      .from(userFeedback)
      .where(eq(userFeedback.submittedByUserId, req.user.id))
      .orderBy(desc(userFeedback.submittedAt))
      .limit(pageSize)
      .offset(offset);
    const totalRows = await this.db
      .select({ value: count() })
      .from(userFeedback)
      .where(eq(userFeedback.submittedByUserId, req.user.id));
    return { items: rows, page, pageSize, total: totalRows[0]?.value ?? 0 };
  }

  @Get('admin/feedback')
  @Roles('hr', 'system_admin')
  async listAll(@Query() q: ListQueryDto) {
    const { page, pageSize, offset } = paginate(q);
    const filter = parseDoUpgradeFilter(q.doUpgrade);
    const where = filter === undefined ? undefined : eq(userFeedback.doUpgrade, filter);
    const rows = await this.db
      .select()
      .from(userFeedback)
      .where(where)
      .orderBy(desc(userFeedback.submittedAt))
      .limit(pageSize)
      .offset(offset);
    const totalRows = await this.db.select({ value: count() }).from(userFeedback).where(where);
    return { items: rows, page, pageSize, total: totalRows[0]?.value ?? 0 };
  }

  @Patch('admin/feedback/bulk-upgrade')
  @Roles('hr', 'system_admin')
  async bulkUpgrade(@Body() dto: BulkUpgradeDto) {
    const updated = await this.db
      .update(userFeedback)
      .set({ doUpgrade: dto.doUpgrade })
      .where(inArray(userFeedback.id, dto.ids))
      .returning({ id: userFeedback.id, doUpgrade: userFeedback.doUpgrade });
    return { updated, count: updated.length };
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

function parseDoUpgradeFilter(raw: string | undefined): boolean | undefined {
  if (raw === undefined) return undefined;
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  throw new BadRequestException('doUpgrade must be "true" or "false"');
}
