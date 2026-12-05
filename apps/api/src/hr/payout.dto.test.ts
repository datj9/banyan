import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { CreateClaimDto, CreateTravelDto, PreviewPayoutDto } from '@/hr/dto';

describe('payout DTO validation', () => {
  it('accepts supported payout currencies on reimbursement create', async () => {
    const dto = Object.assign(new CreateClaimDto(), {
      category: 'transport',
      amountIdr: 100_000,
      currency: 'USD',
      payoutCurrency: 'VND',
    });

    const errors = await validate(dto);

    expect(errors).toHaveLength(0);
  });

  it('rejects unsupported payout currencies on reimbursement create', async () => {
    const dto = Object.assign(new CreateClaimDto(), {
      category: 'transport',
      amountIdr: 100_000,
      currency: 'USD',
      payoutCurrency: 'EUR',
    });

    const errors = await validate(dto);

    expect(errors.some((error) => error.property === 'payoutCurrency')).toBe(true);
  });

  it('accepts supported payout currencies on travel create', async () => {
    const dto = Object.assign(new CreateTravelDto(), {
      destination: 'Hanoi',
      startDate: '2026-01-01',
      endDate: '2026-01-03',
      payoutCurrency: 'VND',
    });

    const errors = await validate(dto);

    expect(errors).toHaveLength(0);
  });

  it('validates preview currency inputs', async () => {
    const dto = Object.assign(new PreviewPayoutDto(), {
      originalAmount: 100,
      originalCurrency: 'USD',
      payoutCurrency: 'IDR',
    });

    const errors = await validate(dto);

    expect(errors).toHaveLength(0);
  });

  it('preview accepts optional asOfDate (YYYY-MM-DD)', async () => {
    const dto = Object.assign(new PreviewPayoutDto(), {
      originalAmount: 100,
      originalCurrency: 'USD',
      payoutCurrency: 'IDR',
      asOfDate: '2026-06-01',
    });

    const errors = await validate(dto);
    expect(errors).toHaveLength(0);
  });

  it('preview rejects malformed asOfDate', async () => {
    const dto = Object.assign(new PreviewPayoutDto(), {
      originalAmount: 100,
      originalCurrency: 'USD',
      payoutCurrency: 'IDR',
      asOfDate: '01/06/2026', // not ISO
    });

    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'asOfDate')).toBe(true);
  });

  it('reimbursement create accepts 2-decimal USD amount (Bug A regression)', async () => {
    // Old DTO had @IsInt — would reject 193.85. New DTO allows up to 2dp so
    // USD cents can be expressed. This vector matches the user-reported case.
    const dto = Object.assign(new CreateClaimDto(), {
      category: 'transport',
      amountIdr: 193.85,
      currency: 'USD',
      payoutCurrency: 'IDR',
    });

    const errors = await validate(dto);
    expect(errors).toHaveLength(0);
  });

  it('reimbursement create rejects more than 2 decimal places', async () => {
    const dto = Object.assign(new CreateClaimDto(), {
      category: 'transport',
      amountIdr: 193.857,
      currency: 'USD',
      payoutCurrency: 'IDR',
    });

    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'amountIdr')).toBe(true);
  });

  it('travel create accepts optional originalAmount (Bug E)', async () => {
    const dto = Object.assign(new CreateTravelDto(), {
      destination: 'Hanoi',
      startDate: '2026-01-01',
      endDate: '2026-01-03',
      payoutCurrency: 'VND',
      originalAmount: 1_500_000.5,
    });

    const errors = await validate(dto);
    expect(errors).toHaveLength(0);
  });
});
