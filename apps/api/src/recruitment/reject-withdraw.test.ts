// DTO + stage-set tests for the slice 7 reject/withdraw controller.
import 'reflect-metadata';
import { describe, it, expect } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  RejectCandidateDto,
  WithdrawCandidateDto,
  WITHDRAW_ELIGIBLE_STAGES,
  REJECT_ELIGIBLE_STAGES,
} from '@/recruitment/reject-withdraw.controller';

async function fields(dto: object) {
  return (await validate(dto)).map((e) => e.property);
}

describe('RejectCandidateDto', () => {
  it('accepts empty body (override reason optional at DTO layer)', async () => {
    expect(await fields(plainToInstance(RejectCandidateDto, {}))).toEqual([]);
  });
  it('accepts an override reason', async () => {
    expect(
      await fields(plainToInstance(RejectCandidateDto, { overrideReason: 'pay mismatch' })),
    ).toEqual([]);
  });
  it('rejects an empty-string override reason', async () => {
    expect(await fields(plainToInstance(RejectCandidateDto, { overrideReason: '' }))).toContain(
      'overrideReason',
    );
  });
});

describe('WithdrawCandidateDto', () => {
  it('accepts a non-empty reason', async () => {
    expect(await fields(plainToInstance(WithdrawCandidateDto, { reason: 'changed mind' }))).toEqual(
      [],
    );
  });
  it('rejects an empty reason', async () => {
    expect(await fields(plainToInstance(WithdrawCandidateDto, { reason: '' }))).toContain('reason');
  });
  it('rejects a missing reason', async () => {
    expect(await fields(plainToInstance(WithdrawCandidateDto, {}))).toContain('reason');
  });
});

describe('stage sets', () => {
  it('WITHDRAW_ELIGIBLE_STAGES excludes terminal stages', () => {
    expect(WITHDRAW_ELIGIBLE_STAGES.has('hired')).toBe(false);
    expect(WITHDRAW_ELIGIBLE_STAGES.has('rejected')).toBe(false);
    expect(WITHDRAW_ELIGIBLE_STAGES.has('withdrawn')).toBe(false);
  });

  it('WITHDRAW_ELIGIBLE_STAGES allows every non-terminal stage', () => {
    for (const s of ['new', 'interviewing', 'offer_sent', 'offer_accepted', 'offer_declined']) {
      expect(WITHDRAW_ELIGIBLE_STAGES.has(s)).toBe(true);
    }
  });

  it('REJECT_ELIGIBLE_STAGES excludes terminal stages and offer_accepted', () => {
    expect(REJECT_ELIGIBLE_STAGES.has('hired')).toBe(false);
    expect(REJECT_ELIGIBLE_STAGES.has('rejected')).toBe(false);
    expect(REJECT_ELIGIBLE_STAGES.has('withdrawn')).toBe(false);
    // Cannot reject an already-accepted offer; HR must withdraw + reject in
    // sequence if they want to back out, which is a separate workflow.
    expect(REJECT_ELIGIBLE_STAGES.has('offer_accepted')).toBe(false);
  });
});
