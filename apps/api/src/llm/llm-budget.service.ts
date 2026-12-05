import { ForbiddenException, Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import { llmUsageMonthly, organizationSettings } from '@/db/schema';
import { priceFor, type TokenUsage } from '@/llm/llm-pricing';

const DEFAULT_PER_USER_BUDGET_CENTS = 50;
const DEFAULT_ORG_BUDGET_CENTS = 5000;
type AiBudgetType = 'per_user' | 'org_pool';

interface AiBudgetSettings {
  aiBudgetType: AiBudgetType;
  perUserCap: number;
  orgCap: number;
}

@Injectable()
export class LlmBudgetService {
  private readonly logger = new Logger(LlmBudgetService.name);

  constructor(@Inject(DB) private readonly db: Db) {}

  // Read admin settings each time so runtime changes take effect without a deploy.
  private async budgetSettings(): Promise<AiBudgetSettings> {
    const [row] = await this.db
      .select({
        aiBudgetType: organizationSettings.aiBudgetType,
        perUserCap: organizationSettings.aiBudgetUsdCentsPerUserMonth,
        orgCap: organizationSettings.aiBudgetUsdCentsOrgMonth,
      })
      .from(organizationSettings)
      .limit(1);
    return {
      aiBudgetType: row?.aiBudgetType === 'org_pool' ? 'org_pool' : 'per_user',
      perUserCap: row?.perUserCap ?? DEFAULT_PER_USER_BUDGET_CENTS,
      orgCap: row?.orgCap ?? DEFAULT_ORG_BUDGET_CENTS,
    };
  }

  private currentYearMonth(): string {
    return new Date().toISOString().slice(0, 7);
  }

  // Throws ForbiddenException when selected budget is already spent this
  // calendar month. A small overshoot from concurrent calls is accepted.
  async assertWithinBudget(userId: string): Promise<void> {
    const settings = await this.budgetSettings();
    const yearMonth = this.currentYearMonth();

    if (settings.aiBudgetType === 'org_pool') {
      await this.assertOrgPoolWithinBudget(yearMonth, settings.orgCap);
      return;
    }

    await this.assertUserWithinBudget(userId, yearMonth, settings.perUserCap);
  }

  private async assertUserWithinBudget(
    userId: string,
    yearMonth: string,
    cap: number,
  ): Promise<void> {
    if (cap === 0) {
      throw new ForbiddenException('AI features are disabled (monthly budget = 0)');
    }

    const [row] = await this.db
      .select({ costCents: llmUsageMonthly.costCents })
      .from(llmUsageMonthly)
      .where(and(eq(llmUsageMonthly.userId, userId), eq(llmUsageMonthly.yearMonth, yearMonth)))
      .limit(1);

    if (row && row.costCents >= cap) {
      throw new ForbiddenException(`Monthly AI budget exceeded (${row.costCents}¢ / ${cap}¢)`);
    }
  }

  private async assertOrgPoolWithinBudget(yearMonth: string, cap: number): Promise<void> {
    if (cap === 0) {
      throw new ForbiddenException('AI features are disabled (monthly budget = 0)');
    }

    const [row] = await this.db
      .select({
        costCents: sql<number>`coalesce(sum(${llmUsageMonthly.costCents}), 0)::bigint`.mapWith(
          Number,
        ),
      })
      .from(llmUsageMonthly)
      .where(eq(llmUsageMonthly.yearMonth, yearMonth))
      .limit(1);

    const costCents = row?.costCents ?? 0;
    if (costCents >= cap) {
      throw new ForbiddenException(
        `Monthly organization AI budget exceeded (${costCents}¢ / ${cap}¢)`,
      );
    }
  }

  // Atomic UPSERT increment. Safe under concurrent calls — the unique
  // (user_id, year_month) PK serializes the writes.
  async recordUsage(userId: string, modelId: string, usage: TokenUsage): Promise<void> {
    const costCents = priceFor(modelId, usage);
    const yearMonth = this.currentYearMonth();
    const inputTokens = Math.max(0, usage.inputTokens ?? 0);
    const outputTokens = Math.max(0, usage.outputTokens ?? 0);

    await this.db
      .insert(llmUsageMonthly)
      .values({
        userId,
        yearMonth,
        inputTokens,
        outputTokens,
        costCents,
      })
      .onConflictDoUpdate({
        target: [llmUsageMonthly.userId, llmUsageMonthly.yearMonth],
        set: {
          inputTokens: sql`${llmUsageMonthly.inputTokens} + ${inputTokens}`,
          outputTokens: sql`${llmUsageMonthly.outputTokens} + ${outputTokens}`,
          costCents: sql`${llmUsageMonthly.costCents} + ${costCents}`,
          updatedAt: sql`now()`,
        },
      });

    this.logger.debug(
      {
        event: 'llm_usage_recorded',
        userId,
        modelId,
        inputTokens,
        outputTokens,
        costCents,
        yearMonth,
      },
      'recorded llm usage',
    );
  }
}
