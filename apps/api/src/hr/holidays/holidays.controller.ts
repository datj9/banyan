import { Controller, Get, Query, BadRequestException, UseGuards } from '@nestjs/common';
import { HttpStatus } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { StructuredHttpException } from '@/common/errors/structured-http.exception';
import { HolidaysService } from '@/hr/holidays/holidays.service';

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const COUNTRY_PATTERN = /^[A-Z]{2}$/;
const MAX_RANGE_DAYS = 366;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

@ApiTags('holidays')
@ApiBearerAuth()
@Controller('hr/holidays')
@UseGuards(JwtAuthGuard)
export class HolidaysController {
  constructor(private readonly holidaysSvc: HolidaysService) {}

  /**
   * GET /hr/holidays?country=ID&from=YYYY-MM-DD&to=YYYY-MM-DD
   * Returns public holiday dates for the given country within the range.
   */
  @Get()
  async list(
    @Query('country') country: string,
    @Query('from') from: string,
    @Query('to') to: string,
  ): Promise<{ dates: string[]; holidays: { date: string; name: string }[] }> {
    if (!country || !COUNTRY_PATTERN.test(country)) {
      throw new BadRequestException('country must be an ISO 3166-1 alpha-2 code (e.g. ID, VN)');
    }
    if (!DATE_PATTERN.test(from) || !DATE_PATTERN.test(to)) {
      throw new BadRequestException('from and to must be YYYY-MM-DD');
    }
    if (from > to) {
      throw new BadRequestException('from must be on or before to');
    }

    const rangeDays =
      Math.round((new Date(to).getTime() - new Date(from).getTime()) / MS_PER_DAY) + 1;
    if (rangeDays > MAX_RANGE_DAYS) {
      throw new StructuredHttpException({
        status: HttpStatus.BAD_REQUEST,
        error: 'Bad Request',
        message: `date range must not exceed ${MAX_RANGE_DAYS} days`,
        code: 'LEAVE_RANGE_TOO_LARGE',
        field: 'to',
      });
    }

    const holidays = await this.holidaysSvc.listHolidays(country, from, to);
    const dates = holidays.map((h) => h.date);
    return { dates, holidays };
  }
}
