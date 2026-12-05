import {
  IsString,
  IsInt,
  IsNumber,
  Min,
  IsDateString,
  IsBoolean,
  IsOptional,
  IsIn,
  MaxLength,
  Matches,
  IsArray,
  ValidateNested,
  ArrayMaxSize,
  IsPositive,
  IsUUID,
  Max,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty } from '@nestjs/swagger';
import { DAY_PORTIONS, type DayPortion } from '@/hr/leave-accrual';
import { REIMBURSEMENT_CURRENCIES } from '@/hr/fx-converter';

export { DAY_PORTIONS, type DayPortion };

export const TRAVEL_BREAKDOWN_CATEGORIES = [
  'per_diem',
  'personal_vehicle',
  'transportation',
  'accommodation',
  'meals',
  'communication',
  'registration',
  'entertainment',
  'visa',
  'insurance',
  'other',
] as const;

export class CreateClaimDto {
  @ApiProperty({
    description: 'Category code (slug). Validated against claim_categories table at request time.',
  })
  @IsString()
  @Matches(/^[a-z0-9_]{2,40}$/, { message: 'category must be lower_snake code' })
  category!: string;

  @ApiProperty({
    required: false,
    description: 'When true, saves as draft without starting workflow.',
  })
  @IsOptional()
  @IsBoolean()
  isDraft?: boolean;

  @ApiProperty({ required: false, description: 'ISO 4217 currency code. Defaults to IDR.' })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Z]{3}$/, { message: 'currency must be ISO 4217 (3 uppercase letters)' })
  currency?: string;

  @ApiProperty({ required: false, enum: REIMBURSEMENT_CURRENCIES })
  @IsOptional()
  @IsString()
  @IsIn(REIMBURSEMENT_CURRENCIES as unknown as string[])
  payoutCurrency?: string;

  @ApiProperty({
    description:
      'Amount in `currency`. Up to 2 decimal places (USD cents) — name kept for back-compat.',
  })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  amountIdr!: number;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  merchant?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiProperty({ required: false, description: 'UUID of cost center' })
  @IsOptional()
  @IsUUID()
  costCenterId?: string;

  // OCR-extracted fields. Populated when the claim is created from
  // POST /receipts/scan. All optional so manual entry still works.
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  vendor?: string;

  @ApiProperty({ required: false, description: 'YYYY-MM-DD' })
  @IsOptional()
  @IsDateString()
  claimDate?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(10_000)
  rawOcrText?: string;

  @ApiProperty({ required: false, description: '0..1 OCR confidence' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1)
  ocrConfidence?: number;

  @ApiProperty({ required: false, enum: ['vision', 'tesseract'] })
  @IsOptional()
  @IsString()
  @IsIn(['vision', 'tesseract'])
  ocrSource?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  requiresReview?: boolean;
}

export class DecideDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  comment?: string;
}

export class CreateLeaveDto {
  @ApiProperty({
    description: 'Leave type slug — built-in types or any custom slug added via the policy API.',
    example: 'annual',
  })
  @IsString()
  @Matches(/^[a-z0-9_]{2,40}$/, { message: 'leaveType must be a valid slug' })
  leaveType!: string;

  @ApiProperty()
  @IsDateString()
  startDate!: string;

  @ApiProperty()
  @IsDateString()
  endDate!: string;

  @ApiProperty({ enum: DAY_PORTIONS, required: false })
  @IsOptional()
  @IsIn(DAY_PORTIONS as unknown as string[])
  dayPortion?: DayPortion;

  @ApiProperty({ enum: DAY_PORTIONS, required: false })
  @IsOptional()
  @IsIn(DAY_PORTIONS as unknown as string[])
  startDayPortion?: DayPortion;

  @ApiProperty({ enum: DAY_PORTIONS, required: false })
  @IsOptional()
  @IsIn(DAY_PORTIONS as unknown as string[])
  endDayPortion?: DayPortion;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class ClaimFieldsDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @Matches(/^[a-z0-9_]{2,40}$/, { message: 'category must be lower_snake code' })
  category?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Z]{3}$/, { message: 'currency must be ISO 4217 (3 uppercase letters)' })
  currency?: string;

  @ApiProperty({ required: false, description: 'Amount in `currency`. Up to 2 decimal places.' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  amountIdr?: number;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsUUID()
  costCenterId?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  vendor?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsDateString()
  claimDate?: string;
}

export class UpdateDraftDto extends ClaimFieldsDto {}

export class ResubmitClaimDto extends ClaimFieldsDto {}

/** POST /reimbursement/admin/exchange-rates */
export class CreateExchangeRateDto {
  @ApiProperty({
    description: 'ISO 4217 source currency, e.g. USD',
    enum: REIMBURSEMENT_CURRENCIES,
  })
  @IsString()
  @IsIn(REIMBURSEMENT_CURRENCIES as unknown as string[])
  fromCurrency!: string;

  @ApiProperty({
    description: 'ISO 4217 target currency, e.g. IDR',
    enum: REIMBURSEMENT_CURRENCIES,
  })
  @IsString()
  @IsIn(REIMBURSEMENT_CURRENCIES as unknown as string[])
  toCurrency!: string;

  @ApiProperty({ description: 'Exchange rate (positive, e.g. 15500 for USD→IDR)' })
  @IsNumber()
  @Min(0.000001)
  rate!: number;

  @ApiProperty({ description: 'Rate effective date YYYY-MM-DD' })
  @IsDateString()
  effectiveDate!: string;
}

/** PUT /reimbursement/admin/exchange-rates/:id */
export class UpdateExchangeRateDto {
  @ApiProperty({ required: false, enum: REIMBURSEMENT_CURRENCIES })
  @IsOptional()
  @IsString()
  @IsIn(REIMBURSEMENT_CURRENCIES as unknown as string[])
  fromCurrency?: string;

  @ApiProperty({ required: false, enum: REIMBURSEMENT_CURRENCIES })
  @IsOptional()
  @IsString()
  @IsIn(REIMBURSEMENT_CURRENCIES as unknown as string[])
  toCurrency?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsNumber()
  @Min(0.000001)
  rate?: number;

  @ApiProperty({ required: false, description: 'Rate effective date YYYY-MM-DD' })
  @IsOptional()
  @IsDateString()
  effectiveDate?: string;
}

// ─── Employee dashboard DTO ───────────────────────────────────────────────────

/** Non-PII aggregate widget for HR admin employee dashboard. */
export interface EmployeeDashboardDto {
  headcount: {
    total: number;
    byCountry: Array<{ countryCode: string; count: number }>;
    byStatus: Array<{ status: string; count: number }>;
  };
  probationWatchlist: Array<{
    id: string;
    fullName: string;
    countryCode: string;
    jobGrade: string;
    probationEndDate: string;
  }>;
  contractEndingSoon: Array<{
    id: string;
    fullName: string;
    countryCode: string;
    jobGrade: string;
    employmentStatus: string;
    separationDate: string;
  }>;
  leaveUsage: {
    year: number;
    byCountry: Array<{ countryCode: string; avgUsedDays: number }>;
    top5: Array<{ fullName: string; jobGrade: string; usedDays: number }>;
  };
  upcomingBirthdays: Array<{
    fullName: string;
    jobGrade: string;
    countryCode: string;
    birthDate: string;
  }> | null;
}

export class TravelBreakdownItemDto {
  @ApiProperty({ enum: TRAVEL_BREAKDOWN_CATEGORIES })
  @IsString()
  @IsIn(TRAVEL_BREAKDOWN_CATEGORIES as unknown as string[])
  category!: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(280)
  description?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsDateString()
  itemDate?: string;

  @ApiProperty()
  @IsNumber()
  @IsPositive()
  amount!: number;

  @ApiProperty()
  @IsString()
  @Matches(/^[A-Z]{3}$/, { message: 'currency must be ISO 4217' })
  currency!: string;
}

export class CreateTravelDto {
  @ApiProperty()
  @IsString()
  @MaxLength(200)
  destination!: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  isInternational?: boolean;

  @ApiProperty()
  @IsDateString()
  startDate!: string;

  @ApiProperty()
  @IsDateString()
  endDate!: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsInt()
  @Min(0)
  kmEstimate?: number;

  @ApiProperty({ required: false, description: 'ISO 4217 currency for the trip' })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Z]{3}$/, { message: 'currency must be ISO 4217' })
  currency?: string;

  @ApiProperty({ required: false, enum: REIMBURSEMENT_CURRENCIES })
  @IsOptional()
  @IsString()
  @IsIn(REIMBURSEMENT_CURRENCIES as unknown as string[])
  payoutCurrency?: string;

  @ApiProperty({
    required: false,
    description:
      'Estimated trip total in `currency` (per-diem + vehicle). Up to 2 decimals. ' +
      'When omitted, the server sums same-currency breakdownItems.',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  originalAmount?: number;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  purpose?: string;

  @ApiProperty({ required: false, type: [TravelBreakdownItemDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => TravelBreakdownItemDto)
  breakdownItems?: TravelBreakdownItemDto[];
}

export class EditTravelDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  destination?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  isInternational?: boolean;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsDateString()
  startDate?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsDateString()
  endDate?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsInt()
  @Min(0)
  kmEstimate?: number;

  @ApiProperty({ required: false, description: 'ISO 4217 currency for the trip' })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Z]{3}$/, { message: 'currency must be ISO 4217' })
  currency?: string;

  @ApiProperty({ required: false, type: [TravelBreakdownItemDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => TravelBreakdownItemDto)
  breakdownItems?: TravelBreakdownItemDto[];
}

export class ReRequestTravelDto extends DecideDto {}

export class PreviewPayoutDto {
  @ApiProperty({ description: 'Original amount before payout conversion (up to 2 decimals)' })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  originalAmount!: number;

  @ApiProperty({ enum: REIMBURSEMENT_CURRENCIES })
  @IsString()
  @IsIn(REIMBURSEMENT_CURRENCIES as unknown as string[])
  originalCurrency!: string;

  @ApiProperty({ enum: REIMBURSEMENT_CURRENCIES })
  @IsString()
  @IsIn(REIMBURSEMENT_CURRENCIES as unknown as string[])
  payoutCurrency!: string;

  @ApiProperty({
    required: false,
    description:
      'Ignored for business travel previews. The server uses today as the FX date because trips can be booked for future dates.',
  })
  @IsOptional()
  @IsDateString()
  asOfDate?: string;
}

// ─── Travel expense line DTOs (HR-23) ─────────────────────────────────────────

/** POST /travel/:id/expense-lines */
export class AddExpenseLineDto {
  @ApiProperty({ description: 'Amount in the original receipt currency (positive)' })
  @IsNumber()
  @Min(0.01)
  originalAmount!: number;

  @ApiProperty({ enum: REIMBURSEMENT_CURRENCIES, description: 'Receipt currency' })
  @IsString()
  @IsIn(REIMBURSEMENT_CURRENCIES as unknown as string[])
  originalCurrency!: string;

  @ApiProperty({ description: 'Date of the expense, YYYY-MM-DD' })
  @IsDateString()
  expenseDate!: string;

  @ApiProperty({ required: false, description: 'Vendor / merchant name' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  vendor?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiProperty({ required: false, description: 'UUID of the uploaded receipt file' })
  @IsOptional()
  @IsUUID()
  receiptFileId?: string;

  @ApiProperty({ required: false, description: 'Raw OCR text from receipt scan' })
  @IsOptional()
  @IsString()
  @MaxLength(10_000)
  rawOcrText?: string;

  @ApiProperty({ required: false, description: '0..1 OCR confidence score' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1)
  ocrConfidence?: number;

  @ApiProperty({ required: false, enum: ['vision', 'tesseract'] })
  @IsOptional()
  @IsString()
  @IsIn(['vision', 'tesseract'])
  ocrSource?: string;
}

/** PATCH /travel/:id/expense-lines/:lineId */
export class EditExpenseLineDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsNumber()
  @Min(0.01)
  originalAmount?: number;

  @ApiProperty({ required: false, enum: REIMBURSEMENT_CURRENCIES })
  @IsOptional()
  @IsString()
  @IsIn(REIMBURSEMENT_CURRENCIES as unknown as string[])
  originalCurrency?: string;

  @ApiProperty({ required: false, description: 'YYYY-MM-DD' })
  @IsOptional()
  @IsDateString()
  expenseDate?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  vendor?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsUUID()
  receiptFileId?: string;
}

const EXPENSE_DECISION_ACTIONS = ['approve', 'change_request', 'void'] as const;
type ExpenseDecisionAction = (typeof EXPENSE_DECISION_ACTIONS)[number];

export class ExpenseLineDecisionDto {
  @ApiProperty({ description: 'UUID of the expense line to act on' })
  @IsUUID()
  lineId!: string;

  @ApiProperty({ enum: EXPENSE_DECISION_ACTIONS })
  @IsIn(EXPENSE_DECISION_ACTIONS as unknown as string[])
  action!: ExpenseDecisionAction;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  comment?: string;
}

/** POST /travel/:id/expense-lines/decide */
export class DecideExpenseLinesDto {
  @ApiProperty({ type: [ExpenseLineDecisionDto] })
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => ExpenseLineDecisionDto)
  decisions!: ExpenseLineDecisionDto[];
}
