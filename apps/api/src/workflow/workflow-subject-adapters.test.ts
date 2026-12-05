import { describe, expect, it, vi } from 'vitest';
import { fromAny } from '@total-typescript/shoehorn';
import type { Db } from '@/db/db.module';
import { syncWorkflowSubjectStatus } from '@/workflow/workflow-subject-adapters';

describe('syncWorkflowSubjectStatus', () => {
  it('skips travel writes for change_requested and warns', async () => {
    const db = fromAny<Db>({ update: vi.fn() });
    const logger = { warn: vi.fn() };

    const result = await syncWorkflowSubjectStatus(
      db,
      'travel',
      'travel-1',
      'change_requested',
      logger,
    );

    expect(result).toBeNull();
    expect((db as unknown as { update: ReturnType<typeof vi.fn> }).update).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('invalid travel status'));
  });

  it('skips unknown request types without a write', async () => {
    const db = fromAny<Db>({ update: vi.fn() });

    const result = await syncWorkflowSubjectStatus(db, 'unknown', 'subject-1', 'approved');

    expect(result).toBeNull();
    expect((db as unknown as { update: ReturnType<typeof vi.fn> }).update).not.toHaveBeenCalled();
  });

  it('issues exactly one update for valid travel statuses', async () => {
    const where = vi.fn().mockResolvedValue(undefined);
    const set = vi.fn(() => ({ where }));
    const update = vi.fn(() => ({ set }));
    const db = fromAny<Db>({ update });

    const result = await syncWorkflowSubjectStatus(db, 'travel', 'travel-1', 'approved');

    expect(result).toBeNull();
    expect(update).toHaveBeenCalledTimes(1);
    expect(set).toHaveBeenCalledWith({ status: 'approved' });
  });
});
