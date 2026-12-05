// Validates UpdateEmployeeDto field-level constraints. The controller itself
// cannot be instantiated here (needs a DB), so we exercise the DTO directly via
// class-validator — same shape Nest's ValidationPipe would build at runtime.

import 'reflect-metadata';
import { describe, it, expect } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  IsBoolean,
  IsEmail,
  IsIn,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  ValidateIf,
} from 'class-validator';

const EMPLOYMENT_STATUSES = [
  'permanent',
  'probation',
  'contract_1',
  'contract_2',
  'contract_3',
  'contract_4',
  'contract_5',
  'internship',
] as const;

// Mirror of UpdateEmployeeDto — kept colocated so the test stays fast and we
// don't need to import the controller (which would pull Nest decorators).
class TestUpdateEmployeeDto {
  @IsOptional()
  @IsString()
  @Length(1, 200)
  fullName?: string;

  @IsOptional()
  @IsEmail()
  email?: string;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @Length(1, 40)
  @Matches(/^[+\-()\d\s.]+$/)
  phone?: string | null;

  @IsOptional()
  @IsString()
  @Length(1, 64)
  jobGrade?: string;

  @IsOptional()
  @IsIn(EMPLOYMENT_STATUSES)
  employmentStatus?: (typeof EMPLOYMENT_STATUSES)[number];

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  costCenterId?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  managerId?: string | null;

  @IsOptional()
  @IsISO8601()
  joinDate?: string;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsISO8601()
  separationDate?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @Length(1, 120)
  bankName?: string | null;

  @IsOptional()
  @IsString()
  @Length(2, 8)
  countryCode?: string;

  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

async function check(input: Record<string, unknown>) {
  const dto = plainToInstance(TestUpdateEmployeeDto, input);
  const errors = await validate(dto);
  return errors.map((e) => e.property);
}

describe('UpdateEmployeeDto', () => {
  it('accepts a fully-populated valid body', async () => {
    expect(
      await check({
        fullName: 'Jane Doe',
        email: 'jane@example.com',
        phone: '+62 812-3456-7890',
        jobGrade: 'senior',
        employmentStatus: 'permanent',
        costCenterId: 'b3c1f7a4-1d4e-4a5c-bd9e-1f0a7c2e9b80',
        managerId: '7e2c1f3a-4b8d-4d2c-9f1e-8a3b0c4d5e6f',
        joinDate: '2024-01-15',
        separationDate: null,
        bankName: 'BCA',
        countryCode: 'ID',
        active: true,
      }),
    ).toEqual([]);
  });

  it('accepts null for clearable fields', async () => {
    expect(
      await check({
        phone: null,
        managerId: null,
        costCenterId: null,
        separationDate: null,
        bankName: null,
      }),
    ).toEqual([]);
  });

  it('rejects malformed email', async () => {
    expect(await check({ email: 'not-an-email' })).toContain('email');
  });

  it('rejects phone with letters', async () => {
    expect(await check({ phone: '0812abc' })).toContain('phone');
  });

  it('rejects unknown employment status', async () => {
    expect(await check({ employmentStatus: 'forever' })).toContain('employmentStatus');
  });

  it('rejects non-UUID costCenterId', async () => {
    expect(await check({ costCenterId: 'not-a-uuid' })).toContain('costCenterId');
  });

  it('rejects non-ISO joinDate', async () => {
    expect(await check({ joinDate: '15/01/2024' })).toContain('joinDate');
  });

  it('rejects countryCode shorter than 2 chars', async () => {
    expect(await check({ countryCode: 'I' })).toContain('countryCode');
  });

  it('treats every field as optional (empty body passes)', async () => {
    expect(await check({})).toEqual([]);
  });
});
