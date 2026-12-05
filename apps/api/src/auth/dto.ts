import {
  IsEmail,
  IsString,
  MinLength,
  IsOptional,
  IsIn,
  IsUUID,
  IsInt,
  Matches,
  Max,
  MaxLength,
  Min,
  IsDateString,
} from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

// Roles assignable via the /auth/invite endpoint. `system_admin` is deliberately
// excluded so that HR/director callers (who can reach /auth/invite per RolesGuard)
// cannot mint peer-or-higher accounts (privilege escalation H-1). The seed.ts
// bootstrap inserts the initial system_admin directly via the DB layer, and
// any future system_admin needs a dedicated, system_admin-only endpoint.
const INVITE_ROLES = ['employee', 'manager', 'hr', 'director', 'interviewer'] as const;
const STATUSES = [
  'permanent',
  'probation',
  'contract_1',
  'contract_2',
  'contract_3',
  'contract_4',
  'contract_5',
  'internship',
] as const;

export class LoginDto {
  @ApiProperty({ example: 'admin@example.com' })
  @IsEmail()
  email!: string;

  @ApiProperty({ example: 'change_me_8chars' })
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  password!: string;
}

export class RegisterDto {
  @ApiProperty()
  @IsEmail()
  email!: string;

  @ApiProperty()
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  password!: string;

  @ApiProperty({ required: false, enum: INVITE_ROLES })
  @IsOptional()
  @IsIn(INVITE_ROLES as unknown as string[])
  role?: (typeof INVITE_ROLES)[number];

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  fullName?: string;

  @ApiProperty({ required: false, description: 'job_grades.code; FK enforced at DB layer' })
  @IsOptional()
  @IsString()
  @Matches(/^[a-z][a-z0-9_]{0,39}$/, {
    message: 'jobGrade must be a slug (lowercase, [a-z0-9_], starts with letter, max 40 chars)',
  })
  jobGrade?: string;

  @ApiProperty({ required: false, enum: STATUSES })
  @IsOptional()
  @IsIn(STATUSES as unknown as string[])
  employmentStatus?: (typeof STATUSES)[number];

  @ApiProperty({ required: false, description: 'ISO 4217 currency for salary. Defaults to IDR.' })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Z]{3}$/, { message: 'salaryCurrency must be ISO 4217' })
  salaryCurrency?: string;

  @ApiProperty({
    required: false,
    description: 'ISO 3166-1 alpha-2 country code for payroll. Defaults to ID.',
  })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Z]{2}$/, { message: 'countryCode must be ISO 3166-1 alpha-2 (e.g. ID, VN)' })
  countryCode?: string;

  @ApiProperty({ required: false, description: 'employees.id of the line manager (optional).' })
  @IsOptional()
  @IsUUID()
  managerId?: string;

  @ApiProperty({ required: false, description: 'cost_centers.id (department) for this employee.' })
  @IsOptional()
  @IsUUID()
  costCenterId?: string;

  @ApiProperty({
    required: false,
    description: 'Free-form job title (e.g. "Senior Backend Engineer"). Distinct from jobGrade.',
  })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title?: string;

  @ApiProperty({
    required: false,
    description: 'Override the auto-generated employee code. Must be unique; uppercased on insert.',
  })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Z0-9][A-Z0-9_-]{1,31}$/i, {
    message:
      'employeeCode must be 2-32 alphanumeric chars (with optional - or _, starting alphanumeric).',
  })
  employeeCode?: string;

  @ApiProperty({ required: false, description: 'ISO 8601 join date. Defaults to now.' })
  @IsOptional()
  @IsDateString()
  joinDate?: string;

  @ApiProperty({
    required: false,
    description:
      'ISO 8601 probation end date. Overrides probationDays-based calculation when present.',
  })
  @IsOptional()
  @IsDateString()
  probationEndDate?: string;

  @ApiProperty({
    required: false,
    description:
      'Override the country default probation length (days). 0 disables probation. Omit to use the country default.',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(365)
  probationDays?: number;

  @ApiProperty({ required: false, description: 'Gender: M = Male, F = Female' })
  @IsOptional()
  @IsIn(['M', 'F'])
  gender?: string;

  @ApiProperty({ required: false, description: 'Date of birth (YYYY-MM-DD)' })
  @IsOptional()
  @IsDateString()
  dateOfBirth?: string;

  @ApiProperty({ required: false, description: 'Place of birth' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  placeOfBirth?: string;

  @ApiProperty({ required: false, description: 'Hometown / city of origin' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  hometown?: string;

  @ApiProperty({ required: false, description: 'Religion' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  religion?: string;

  @ApiProperty({ required: false, description: 'Last education (e.g. S1, SMA)' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  lastEducation?: string;

  @ApiProperty({ required: false, description: 'ID card address (KTP address)' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  idCardAddress?: string;

  @ApiProperty({ required: false, description: 'Residential / domicile address' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  residentialAddress?: string;

  @ApiProperty({ required: false, description: 'Bank account holder name' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  bankAccountHolderName?: string;

  @ApiProperty({ required: false, description: 'Salary basis: gross or net' })
  @IsOptional()
  @IsIn(['gross', 'net'])
  salaryBasis?: string;

  @ApiProperty({ required: false, description: 'BPJS Kesehatan number (optional)' })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  bpjsKesehatanNo?: string;

  @ApiProperty({ required: false, description: 'BPJS Ketenagakerjaan number (optional)' })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  bpjsKetenagakerjaanNo?: string;

  @ApiProperty({ required: false, description: 'Emergency contact name' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  emergencyContactName?: string;

  @ApiProperty({ required: false, description: 'Emergency contact phone number' })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  emergencyContactNumber?: string;

  @ApiProperty({ required: false, description: 'Emergency contact relation (e.g. spouse, parent)' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  emergencyContactRelation?: string;
}

export class ChangePasswordDto {
  @ApiProperty()
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  currentPassword!: string;

  @ApiProperty()
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  newPassword!: string;
}

export class VerifyEnableTotpDto {
  @ApiProperty({ description: 'Base32 TOTP secret returned by POST /auth/totp/setup' })
  @IsString()
  @Matches(/^[A-Z2-7]{16,64}$/, { message: 'secret must be a valid base32 TOTP secret' })
  secret!: string;

  @ApiProperty({ description: '6-digit TOTP code from authenticator app' })
  @IsString()
  @Matches(/^\d{6}$/, { message: 'code must be exactly 6 digits' })
  code!: string;
}

export class DisableTotpDto {
  @ApiProperty({ description: 'Current account password to confirm intent' })
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  currentPassword!: string;
}

export class StepUpDto {
  @ApiProperty({ description: '6-digit TOTP code from the authenticator app' })
  @IsString()
  @Matches(/^\d{6}$/, { message: 'code must be exactly 6 digits' })
  code!: string;
}
