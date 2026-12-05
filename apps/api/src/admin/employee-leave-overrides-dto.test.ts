import 'reflect-metadata';
import { describe, it, expect } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';

class TestPatchLeaveOverrideDto {
  @IsInt()
  @Min(2020)
  @Max(2100)
  year!: number;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsNumber()
  @Min(0)
  @Max(120)
  quotaOverride?: number | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsNumber()
  @Min(-120)
  @Max(120)
  adjustment?: number | null;

  @IsString()
  @MinLength(3)
  reason!: string;
}

async function check(input: Record<string, unknown>) {
  const dto = plainToInstance(TestPatchLeaveOverrideDto, input);
  const errors = await validate(dto);
  return errors.map((e) => e.property);
}

describe('PatchLeaveOverrideDto', () => {
  it('accepts a valid full body', async () => {
    expect(
      await check({ year: 2026, quotaOverride: 14, adjustment: 2, reason: 'project bonus' }),
    ).toEqual([]);
  });

  it('accepts null quotaOverride and adjustment to clear overrides', async () => {
    expect(
      await check({ year: 2026, quotaOverride: null, adjustment: null, reason: 'reset' }),
    ).toEqual([]);
  });

  it('accepts body with only reason (no overrides)', async () => {
    expect(await check({ year: 2026, reason: 'just a reason' })).toEqual([]);
  });

  it('rejects missing reason', async () => {
    expect(await check({ year: 2026, quotaOverride: 5 })).toContain('reason');
  });

  it('rejects reason shorter than 3 chars', async () => {
    expect(await check({ year: 2026, reason: 'ab' })).toContain('reason');
  });

  it('rejects quotaOverride above 120', async () => {
    expect(await check({ year: 2026, quotaOverride: 121, reason: 'test' })).toContain(
      'quotaOverride',
    );
  });

  it('rejects negative quotaOverride', async () => {
    expect(await check({ year: 2026, quotaOverride: -1, reason: 'test' })).toContain(
      'quotaOverride',
    );
  });

  it('rejects adjustment above 120', async () => {
    expect(await check({ year: 2026, adjustment: 121, reason: 'test' })).toContain('adjustment');
  });

  it('rejects adjustment below -120', async () => {
    expect(await check({ year: 2026, adjustment: -121, reason: 'test' })).toContain('adjustment');
  });

  it('rejects year below 2020', async () => {
    expect(await check({ year: 2019, reason: 'test' })).toContain('year');
  });
});
