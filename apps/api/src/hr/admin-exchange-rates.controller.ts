import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle, seconds } from '@nestjs/throttler';
import { IsDateString, IsIn, IsOptional, IsString } from 'class-validator';
import type { Request } from 'express';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import { Roles, type AppRole } from '@/hr/roles.decorator';
import { CreateExchangeRateDto, UpdateExchangeRateDto } from '@/hr/dto';
import { ExchangeRateService } from '@/hr/exchange-rate.service';
import { REIMBURSEMENT_CURRENCIES } from '@/hr/fx-converter';

interface AuthedRequest extends Request {
  user: { id: string; email: string; role: AppRole };
}

class SyncExchangeRatesDto {
  @IsOptional()
  @IsDateString()
  asOfDate?: string;
}

class FetchExchangeRateDto extends SyncExchangeRatesDto {
  @IsString()
  @IsIn(REIMBURSEMENT_CURRENCIES as unknown as string[])
  fromCurrency!: string;

  @IsString()
  @IsIn(REIMBURSEMENT_CURRENCIES as unknown as string[])
  toCurrency!: string;
}

/**
 * Admin CRUD for the `exchange_rates` table plus a manual sync trigger that
 * reuses {@link ExchangeRateService.fetchAndPersistDaily}.
 *
 * Mounted at `/admin/exchange-rates` so the admin UI lives at the same root
 * as other admin screens. The legacy create endpoint at
 * `/reimbursement/admin/exchange-rates` is preserved for back-compat but the
 * frontend should target this controller for new work.
 */
@ApiTags('admin-exchange-rates')
@ApiBearerAuth()
@Controller('admin/exchange-rates')
@UseGuards(JwtAuthGuard, RolesGuard)
export class AdminExchangeRatesController {
  constructor(private readonly exchangeRateService: ExchangeRateService) {}

  @Get()
  @Roles('hr', 'system_admin')
  async list(
    @Query('fromCurrency') fromCurrency?: string,
    @Query('toCurrency') toCurrency?: string,
    @Query('effectiveDate') effectiveDate?: string,
  ) {
    return this.exchangeRateService.list({ fromCurrency, toCurrency, effectiveDate });
  }

  @Post()
  @Roles('hr', 'system_admin')
  @HttpCode(HttpStatus.CREATED)
  async create(@Req() req: AuthedRequest, @Body() dto: CreateExchangeRateDto) {
    return this.exchangeRateService.upsertManual(req.user.id, dto, req.ip ?? null);
  }

  @Patch(':id')
  @Roles('hr', 'system_admin')
  async update(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body() dto: UpdateExchangeRateDto,
  ) {
    const result = await this.exchangeRateService.updateManual(
      id,
      req.user.id,
      dto,
      req.ip ?? null,
    );
    if (!result) throw new NotFoundException();
    return result;
  }

  @Delete(':id')
  @Roles('hr', 'system_admin')
  @HttpCode(200)
  async remove(@Req() req: AuthedRequest, @Param('id') id: string) {
    const result = await this.exchangeRateService.remove(id, req.user.id, req.ip ?? null);
    if (!result) throw new NotFoundException();
    return result;
  }

  /**
   * Manually trigger the same daily auto-fetch routine that the cron uses.
   * Useful when an admin needs rates immediately and doesn't want to wait
   * for the 02:30 schedule.
   */
  @Post('sync')
  @Roles('hr', 'system_admin')
  @Throttle({ medium: { limit: 2, ttl: seconds(60) } })
  @HttpCode(200)
  async sync(@Body() dto: SyncExchangeRatesDto) {
    return this.exchangeRateService.fetchAndPersistDaily(dto.asOfDate);
  }

  /**
   * Preview a single pair's OXR rate without writing to the DB. Used by the
   * admin "Add rate" form so the user can prefill the rate from OXR and then
   * tweak it manually before saving.
   */
  @Post('fetch')
  @Roles('hr', 'system_admin')
  @Throttle({ medium: { limit: 10, ttl: seconds(60) } })
  @HttpCode(200)
  async fetch(@Body() dto: FetchExchangeRateDto) {
    const date = dto.asOfDate ?? new Date().toISOString().slice(0, 10);
    return this.exchangeRateService.fetchPairRate({
      fromCurrency: dto.fromCurrency,
      toCurrency: dto.toCurrency,
      asOfDate: date,
    });
  }

  /**
   * Fetch a single pair's OXR rate AND persist it as source='auto'. Convenience
   * shortcut for the admin form's "Fetch & save" button.
   */
  @Post('fetch-and-save')
  @Roles('hr', 'system_admin')
  @Throttle({ medium: { limit: 10, ttl: seconds(60) } })
  @HttpCode(HttpStatus.CREATED)
  async fetchAndSave(@Req() req: AuthedRequest, @Body() dto: FetchExchangeRateDto) {
    const date = dto.asOfDate ?? new Date().toISOString().slice(0, 10);
    return this.exchangeRateService.fetchAndPersistPair(
      req.user.id,
      { fromCurrency: dto.fromCurrency, toCurrency: dto.toCurrency, asOfDate: date },
      req.ip ?? null,
    );
  }
}
