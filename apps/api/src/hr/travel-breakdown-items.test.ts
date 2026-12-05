/**
 * CreateTravelDto.breakdownItems validation.
 *
 * Travel breakdown items are user-supplied estimate rows persisted in
 * travel_breakdown_items at trip-creation time. Each row must have a category
 * and a positive amount; currency must be ISO 4217. This test exercises the
 * same decorators Nest's global ValidationPipe runs on every request so any
 * regression that loosens the contract fails here.
 */

import 'reflect-metadata';
import { describe, it, expect } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateTravelDto, EditTravelDto } from '@/hr/dto';

function buildPayload(breakdownItems: unknown): Record<string, unknown> {
  return {
    destination: 'Bali',
    startDate: '2026-06-01',
    endDate: '2026-06-03',
    isInternational: false,
    breakdownItems,
  };
}

function buildEditPayload(breakdownItems: unknown): Record<string, unknown> {
  return {
    destination: 'Bali',
    breakdownItems,
  };
}
async function validatePayload(breakdownItems: unknown) {
  const dto = plainToInstance(CreateTravelDto, buildPayload(breakdownItems));
  return validate(dto, { whitelist: true, forbidNonWhitelisted: false });
}

describe('CreateTravelDto.breakdownItems', () => {
  it('accepts a well-formed array of items', async () => {
    const errors = await validatePayload([
      { category: 'per_diem', amount: 200_000, currency: 'IDR', description: '2 days' },
      { category: 'transportation', amount: 1_500_000, currency: 'IDR', itemDate: '2026-06-01' },
    ]);
    expect(errors).toEqual([]);
  });

  it('accepts all valid travel breakdown categories', async () => {
    const validCategories = [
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
    ];
    for (const category of validCategories) {
      const errors = await validatePayload([{ category, amount: 100_000, currency: 'IDR' }]);
      expect(errors).toEqual([]);
    }
  });

  it('rejects unknown category values', async () => {
    const errors = await validatePayload([
      { category: 'random_cost', amount: 100_000, currency: 'IDR' },
    ]);
    expect(errors.length).toBeGreaterThan(0);
    const flattened = JSON.stringify(errors);
    expect(flattened).toMatch(/category/);
  });

  it('accepts an omitted breakdownItems field (optional)', async () => {
    const dto = plainToInstance(CreateTravelDto, {
      destination: 'Bali',
      startDate: '2026-06-01',
      endDate: '2026-06-03',
    });
    const errors = await validate(dto);
    expect(errors).toEqual([]);
  });

  it('rejects items with a non-positive amount', async () => {
    const errors = await validatePayload([{ category: 'per_diem', amount: 0, currency: 'IDR' }]);
    expect(errors.length).toBeGreaterThan(0);
    const flattened = JSON.stringify(errors);
    expect(flattened).toMatch(/isPositive/);
  });

  it('rejects items with a missing category', async () => {
    const errors = await validatePayload([{ amount: 100, currency: 'IDR' }]);
    expect(errors.length).toBeGreaterThan(0);
    const flattened = JSON.stringify(errors);
    expect(flattened).toMatch(/category/);
  });

  it('rejects items with a non-ISO 4217 currency', async () => {
    const errors = await validatePayload([{ category: 'per_diem', amount: 100, currency: 'idr' }]);
    expect(errors.length).toBeGreaterThan(0);
    const flattened = JSON.stringify(errors);
    expect(flattened).toMatch(/currency must be ISO 4217/);
  });

  it('rejects more than 50 items (ArrayMaxSize guard)', async () => {
    const items = Array.from({ length: 51 }, () => ({
      category: 'misc',
      amount: 1,
      currency: 'IDR',
    }));
    const errors = await validatePayload(items);
    expect(errors.length).toBeGreaterThan(0);
    const flattened = JSON.stringify(errors);
    expect(flattened).toMatch(/arrayMaxSize/);
  });
});

describe('EditTravelDto.breakdownItems', () => {
  async function validateEditPayload(breakdownItems: unknown) {
    const dto = plainToInstance(EditTravelDto, buildEditPayload(breakdownItems));
    return validate(dto, { whitelist: true, forbidNonWhitelisted: false });
  }

  it('accepts a well-formed array of items', async () => {
    const errors = await validateEditPayload([
      { category: 'per_diem', amount: 200_000, currency: 'IDR', description: '2 days' },
      { category: 'transportation', amount: 1_500_000, currency: 'IDR', itemDate: '2026-06-01' },
    ]);
    expect(errors).toEqual([]);
  });

  it('accepts an omitted breakdownItems field (optional, edit patch semantics)', async () => {
    const dto = plainToInstance(EditTravelDto, { destination: 'Bali' });
    const errors = await validate(dto);
    expect(errors).toEqual([]);
  });

  it('accepts an explicitly empty array (clears existing items)', async () => {
    const errors = await validateEditPayload([]);
    expect(errors).toEqual([]);
  });

  it('rejects items with a non-positive amount', async () => {
    const errors = await validateEditPayload([
      { category: 'per_diem', amount: 0, currency: 'IDR' },
    ]);
    expect(errors.length).toBeGreaterThan(0);
    const flattened = JSON.stringify(errors);
    expect(flattened).toMatch(/isPositive/);
  });

  it('rejects items with a missing category', async () => {
    const errors = await validateEditPayload([{ amount: 100, currency: 'IDR' }]);
    expect(errors.length).toBeGreaterThan(0);
    const flattened = JSON.stringify(errors);
    expect(flattened).toMatch(/category/);
  });

  it('rejects items with a non-ISO 4217 currency', async () => {
    const errors = await validateEditPayload([
      { category: 'per_diem', amount: 100, currency: 'idr' },
    ]);
    expect(errors.length).toBeGreaterThan(0);
    const flattened = JSON.stringify(errors);
    expect(flattened).toMatch(/currency must be ISO 4217/);
  });

  it('rejects more than 50 items (ArrayMaxSize guard)', async () => {
    const items = Array.from({ length: 51 }, () => ({
      category: 'misc',
      amount: 1,
      currency: 'IDR',
    }));
    const errors = await validateEditPayload(items);
    expect(errors.length).toBeGreaterThan(0);
    const flattened = JSON.stringify(errors);
    expect(flattened).toMatch(/arrayMaxSize/);
  });
});
