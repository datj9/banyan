// Unit tests for slice 6 DTOs.
import 'reflect-metadata';
import { describe, it, expect } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { EmploymentStepDto, PayrollSetupDto } from '@/admin/become-employee.controller';

async function fields(dto: object) {
  return (await validate(dto)).map((e) => e.property);
}

describe('EmploymentStepDto', () => {
  it('accepts a minimal valid body', async () => {
    expect(
      await fields(
        plainToInstance(EmploymentStepDto, {
          jobGrade: 'associate',
          targetEmploymentStatus: 'probation',
        }),
      ),
    ).toEqual([]);
  });

  it('rejects draft as a target employment status', async () => {
    expect(
      await fields(
        plainToInstance(EmploymentStepDto, {
          jobGrade: 'associate',
          targetEmploymentStatus: 'draft',
        }),
      ),
    ).toContain('targetEmploymentStatus');
  });

  it('rejects non-slug jobGrade', async () => {
    expect(
      await fields(
        plainToInstance(EmploymentStepDto, {
          jobGrade: 'Associate!',
          targetEmploymentStatus: 'permanent',
        }),
      ),
    ).toContain('jobGrade');
  });
});

describe('PayrollSetupDto', () => {
  it('accepts a minimal valid body', async () => {
    expect(
      await fields(
        plainToInstance(PayrollSetupDto, {
          baseSalary: 10_000_000,
          bankName: 'BCA',
          bankAccount: '1234567890',
          taxId: '01.234.567.8-901.000',
        }),
      ),
    ).toEqual([]);
  });

  it('rejects negative salary', async () => {
    expect(
      await fields(
        plainToInstance(PayrollSetupDto, {
          baseSalary: -1,
          bankName: 'BCA',
          bankAccount: '1',
          taxId: '1',
        }),
      ),
    ).toContain('baseSalary');
  });

  it('rejects bad countryCode', async () => {
    expect(
      await fields(
        plainToInstance(PayrollSetupDto, {
          baseSalary: 1,
          bankName: 'BCA',
          bankAccount: '1',
          taxId: '1',
          countryCode: 'idn',
        }),
      ),
    ).toContain('countryCode');
  });
});
