/**
 * Unit tests for LlmBudgetService. The DB is stubbed — we verify that:
 *   - assertWithinBudget reads budget mode + caps from admin org settings.
 *   - per_user mode checks only the caller's monthly usage row.
 *   - org_pool mode checks the organization-wide monthly spend sum.
 *   - recordUsage builds an UPSERT (INSERT … ON CONFLICT DO UPDATE) with the
 *     correct cost computed via priceFor.
 */

import { ForbiddenException } from '@nestjs/common';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { LlmBudgetService } from '@/llm/llm-budget.service';
import type { Db } from '@/db/db.module';

type AiBudgetType = 'per_user' | 'org_pool';

interface SettingsRow {
  aiBudgetType: AiBudgetType;
  aiBudgetUsdCentsPerUserMonth: number;
  aiBudgetUsdCentsOrgMonth: number;
}

interface SelectChain {
  from: ReturnType<typeof vi.fn>;
  where: ReturnType<typeof vi.fn>;
  limit: ReturnType<typeof vi.fn>;
}

function makeSelectDb(
  usageRow: { costCents: number } | null,
  settingsRow: SettingsRow | null = {
    aiBudgetType: 'per_user',
    aiBudgetUsdCentsPerUserMonth: 50,
    aiBudgetUsdCentsOrgMonth: 5000,
  },
): {
  db: Db;
  selectMock: ReturnType<typeof vi.fn>;
  whereMock: ReturnType<typeof vi.fn>;
} {
  const settingsLimit = vi.fn().mockResolvedValue(
    settingsRow
      ? [
          {
            aiBudgetType: settingsRow.aiBudgetType,
            perUserCap: settingsRow.aiBudgetUsdCentsPerUserMonth,
            orgCap: settingsRow.aiBudgetUsdCentsOrgMonth,
          },
        ]
      : [],
  );
  const settingsFrom = vi.fn().mockReturnValue({ limit: settingsLimit });

  const usageLimit = vi.fn().mockResolvedValue(usageRow ? [usageRow] : []);
  const whereMock = vi.fn().mockReturnValue({ limit: usageLimit });
  const usageFrom = vi.fn().mockReturnValue({ where: whereMock });

  const selectMock = vi
    .fn()
    .mockReturnValueOnce({ from: settingsFrom } as SelectChain)
    .mockReturnValue({ from: usageFrom } as SelectChain);

  return { db: { select: selectMock } as unknown as Db, selectMock, whereMock };
}

function makeUpsertDb(): {
  db: Db;
  insert: ReturnType<typeof vi.fn>;
  values: ReturnType<typeof vi.fn>;
  onConflictDoUpdate: ReturnType<typeof vi.fn>;
} {
  const onConflictDoUpdate = vi.fn().mockResolvedValue(undefined);
  const values = vi.fn().mockReturnValue({ onConflictDoUpdate });
  const insert = vi.fn().mockReturnValue({ values });
  return { db: { insert } as unknown as Db, insert, values, onConflictDoUpdate };
}

describe('LlmBudgetService.assertWithinBudget', () => {
  beforeEach(() => {
    delete process.env.LLM_BUDGET_USD_CENTS_PER_USER_MONTH;
  });

  afterEach(() => {
    delete process.env.LLM_BUDGET_USD_CENTS_PER_USER_MONTH;
  });

  it('passes silently when the user has no usage row yet', async () => {
    const { db } = makeSelectDb(null);
    const svc = new LlmBudgetService(db);
    await expect(svc.assertWithinBudget('user-1')).resolves.toBeUndefined();
  });

  it('passes when the user is under the admin-configured per-user cap', async () => {
    process.env.LLM_BUDGET_USD_CENTS_PER_USER_MONTH = '10';
    const { db } = makeSelectDb(
      { costCents: 49 },
      { aiBudgetType: 'per_user', aiBudgetUsdCentsPerUserMonth: 50, aiBudgetUsdCentsOrgMonth: 1 },
    );
    const svc = new LlmBudgetService(db);
    await expect(svc.assertWithinBudget('user-1')).resolves.toBeUndefined();
  });

  it('throws ForbiddenException when the user is at the admin-configured per-user cap', async () => {
    const { db } = makeSelectDb(
      { costCents: 50 },
      {
        aiBudgetType: 'per_user',
        aiBudgetUsdCentsPerUserMonth: 50,
        aiBudgetUsdCentsOrgMonth: 5000,
      },
    );
    const svc = new LlmBudgetService(db);
    await expect(svc.assertWithinBudget('user-1')).rejects.toThrow(ForbiddenException);
  });

  it('throws ForbiddenException when the user is over the admin-configured per-user cap', async () => {
    const { db } = makeSelectDb(
      { costCents: 99 },
      {
        aiBudgetType: 'per_user',
        aiBudgetUsdCentsPerUserMonth: 50,
        aiBudgetUsdCentsOrgMonth: 5000,
      },
    );
    const svc = new LlmBudgetService(db);
    await expect(svc.assertWithinBudget('user-1')).rejects.toThrow(/budget exceeded/i);
  });

  it('uses the 50¢ per-user default when no admin settings row exists', async () => {
    const { db } = makeSelectDb({ costCents: 50 }, null);
    const svc = new LlmBudgetService(db);
    await expect(svc.assertWithinBudget('user-1')).rejects.toThrow(ForbiddenException);
  });

  it('rejects every per-user call when the selected cap is 0', async () => {
    const { db } = makeSelectDb(null, {
      aiBudgetType: 'per_user',
      aiBudgetUsdCentsPerUserMonth: 0,
      aiBudgetUsdCentsOrgMonth: 5000,
    });
    const svc = new LlmBudgetService(db);
    await expect(svc.assertWithinBudget('user-1')).rejects.toThrow(/AI features are disabled/i);
  });

  it('ignores env budget when admin config is present', async () => {
    process.env.LLM_BUDGET_USD_CENTS_PER_USER_MONTH = '0';
    const { db } = makeSelectDb(
      { costCents: 49 },
      {
        aiBudgetType: 'per_user',
        aiBudgetUsdCentsPerUserMonth: 50,
        aiBudgetUsdCentsOrgMonth: 5000,
      },
    );
    const svc = new LlmBudgetService(db);
    await expect(svc.assertWithinBudget('user-1')).resolves.toBeUndefined();
  });

  it('passes in org-pool mode when organization spend is under the org cap', async () => {
    const { db } = makeSelectDb(
      { costCents: 4999 },
      { aiBudgetType: 'org_pool', aiBudgetUsdCentsPerUserMonth: 1, aiBudgetUsdCentsOrgMonth: 5000 },
    );
    const svc = new LlmBudgetService(db);
    await expect(svc.assertWithinBudget('user-1')).resolves.toBeUndefined();
  });

  it('throws in org-pool mode when organization spend is at the org cap', async () => {
    const { db } = makeSelectDb(
      { costCents: 5000 },
      {
        aiBudgetType: 'org_pool',
        aiBudgetUsdCentsPerUserMonth: 50,
        aiBudgetUsdCentsOrgMonth: 5000,
      },
    );
    const svc = new LlmBudgetService(db);
    await expect(svc.assertWithinBudget('user-1')).rejects.toThrow(
      /organization AI budget exceeded/i,
    );
  });

  it('rejects every org-pool call when the selected cap is 0', async () => {
    const { db } = makeSelectDb(null, {
      aiBudgetType: 'org_pool',
      aiBudgetUsdCentsPerUserMonth: 50,
      aiBudgetUsdCentsOrgMonth: 0,
    });
    const svc = new LlmBudgetService(db);
    await expect(svc.assertWithinBudget('user-1')).rejects.toThrow(/AI features are disabled/i);
  });
});

describe('LlmBudgetService.recordUsage', () => {
  it('calls insert.values + onConflictDoUpdate with the priced cost in cents', async () => {
    const { db, values, onConflictDoUpdate } = makeUpsertDb();
    const svc = new LlmBudgetService(db);

    await svc.recordUsage('user-1', 'gemini-3-flash-preview', {
      inputTokens: 100_000,
      outputTokens: 50_000,
    });

    expect(values).toHaveBeenCalledTimes(1);
    const valuesArg = values.mock.calls[0]?.[0] as {
      userId: string;
      inputTokens: number;
      outputTokens: number;
      costCents: number;
    };
    expect(valuesArg.userId).toBe('user-1');
    expect(valuesArg.inputTokens).toBe(100_000);
    expect(valuesArg.outputTokens).toBe(50_000);
    expect(valuesArg.costCents).toBe(9);

    expect(onConflictDoUpdate).toHaveBeenCalledTimes(1);
  });

  it('clamps negative usage values to zero before recording', async () => {
    const { db, values } = makeUpsertDb();
    const svc = new LlmBudgetService(db);

    await svc.recordUsage('user-1', 'gemini-3-flash-preview', {
      inputTokens: -10,
      outputTokens: -5,
    });
    const valuesArg = values.mock.calls[0]?.[0] as {
      inputTokens: number;
      outputTokens: number;
      costCents: number;
    };
    expect(valuesArg.inputTokens).toBe(0);
    expect(valuesArg.outputTokens).toBe(0);
    expect(valuesArg.costCents).toBe(0);
  });
});
