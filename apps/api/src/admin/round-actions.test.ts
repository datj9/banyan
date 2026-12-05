// DTO tests for the slice-4 round-actions controller.
import 'reflect-metadata';
import { describe, it, expect } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  ExcuseInterviewerDto,
  MarkOutcomeDto,
  CancelRoundDto,
} from '@/admin/round-actions.controller';

async function fields(dto: object) {
  return (await validate(dto)).map((e) => e.property);
}

describe('ExcuseInterviewerDto', () => {
  const valid = '00000000-0000-4000-8000-000000000001';

  it('accepts a valid body', async () => {
    expect(
      await fields(plainToInstance(ExcuseInterviewerDto, { userId: valid, reason: 'on leave' })),
    ).toEqual([]);
  });

  it('rejects missing reason', async () => {
    expect(await fields(plainToInstance(ExcuseInterviewerDto, { userId: valid }))).toContain(
      'reason',
    );
  });

  it('rejects empty reason', async () => {
    expect(
      await fields(plainToInstance(ExcuseInterviewerDto, { userId: valid, reason: '' })),
    ).toContain('reason');
  });

  it('rejects bad userId', async () => {
    expect(
      await fields(plainToInstance(ExcuseInterviewerDto, { userId: 'nope', reason: 'a' })),
    ).toContain('userId');
  });
});

describe('MarkOutcomeDto', () => {
  it('accepts passed', async () => {
    expect(await fields(plainToInstance(MarkOutcomeDto, { outcome: 'passed' }))).toEqual([]);
  });
  it('accepts failed', async () => {
    expect(await fields(plainToInstance(MarkOutcomeDto, { outcome: 'failed' }))).toEqual([]);
  });
  it('rejects pending (not a decisional outcome)', async () => {
    expect(await fields(plainToInstance(MarkOutcomeDto, { outcome: 'pending' }))).toContain(
      'outcome',
    );
  });
  it('rejects cancelled (use /cancel)', async () => {
    expect(await fields(plainToInstance(MarkOutcomeDto, { outcome: 'cancelled' }))).toContain(
      'outcome',
    );
  });
});

describe('CancelRoundDto', () => {
  it('accepts a valid reason', async () => {
    expect(await fields(plainToInstance(CancelRoundDto, { reason: 'no-show' }))).toEqual([]);
  });
  it('rejects empty reason', async () => {
    expect(await fields(plainToInstance(CancelRoundDto, { reason: '' }))).toContain('reason');
  });
  it('rejects missing reason', async () => {
    expect(await fields(plainToInstance(CancelRoundDto, {}))).toContain('reason');
  });
});
