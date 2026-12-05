// DTO tests for the slice 5 offers controller.
import 'reflect-metadata';
import { describe, it, expect } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { SendOfferDto, DeclineOfferDto } from '@/recruitment/offers.controller';

async function fields(dto: object) {
  return (await validate(dto)).map((e) => e.property);
}

describe('SendOfferDto', () => {
  it('accepts a minimal valid body', async () => {
    expect(
      await fields(
        plainToInstance(SendOfferDto, {
          salaryAmount: 100_000_000,
          salaryCurrency: 'IDR',
          startDate: '2026-07-01',
        }),
      ),
    ).toEqual([]);
  });

  it('accepts a body with bonus', async () => {
    expect(
      await fields(
        plainToInstance(SendOfferDto, {
          salaryAmount: 1,
          salaryCurrency: 'USD',
          bonusAmount: 0,
          startDate: '2026-07-01',
        }),
      ),
    ).toEqual([]);
  });

  it('rejects negative salary', async () => {
    expect(
      await fields(
        plainToInstance(SendOfferDto, {
          salaryAmount: -1,
          salaryCurrency: 'IDR',
          startDate: '2026-07-01',
        }),
      ),
    ).toContain('salaryAmount');
  });

  it('rejects non-ISO currency', async () => {
    expect(
      await fields(
        plainToInstance(SendOfferDto, {
          salaryAmount: 1,
          salaryCurrency: 'idr',
          startDate: '2026-07-01',
        }),
      ),
    ).toContain('salaryCurrency');
  });

  it('rejects non-ISO start date', async () => {
    expect(
      await fields(
        plainToInstance(SendOfferDto, {
          salaryAmount: 1,
          salaryCurrency: 'IDR',
          startDate: 'tomorrow',
        }),
      ),
    ).toContain('startDate');
  });
});

describe('DeclineOfferDto', () => {
  it('accepts a non-empty reason', async () => {
    expect(await fields(plainToInstance(DeclineOfferDto, { reason: 'pay too low' }))).toEqual([]);
  });

  it('rejects empty reason', async () => {
    expect(await fields(plainToInstance(DeclineOfferDto, { reason: '' }))).toContain('reason');
  });
});
