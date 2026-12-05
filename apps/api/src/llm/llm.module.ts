import { Module } from '@nestjs/common';
import { OcrModule } from '@/ocr/ocr.module';
import { LlmService } from '@/llm/llm.service';
import { LlmBudgetService } from '@/llm/llm-budget.service';
import { LlmConfigService } from '@/llm/llm-config.service';
import { LlmModelCatalogService } from '@/llm/llm-model-catalog.service';
import { OutboundAuditService } from '@/llm/outbound-audit.service';
import { InterviewAiController } from '@/llm/interview-ai.controller';
import { LlmConfigController } from '@/llm/llm-config.controller';

export function redisConnection(): { url: string } | { host: string; port: number } {
  return process.env.REDIS_URL
    ? { url: process.env.REDIS_URL }
    : {
        host: process.env.REDIS_HOST ?? 'localhost',
        port: Number(process.env.REDIS_PORT ?? 6379),
      };
}

@Module({
  imports: [OcrModule],
  providers: [
    LlmService,
    LlmBudgetService,
    LlmConfigService,
    LlmModelCatalogService,
    OutboundAuditService,
  ],
  controllers: [InterviewAiController, LlmConfigController],
  exports: [
    LlmService,
    LlmBudgetService,
    LlmConfigService,
    LlmModelCatalogService,
    OutboundAuditService,
  ],
})
export class LlmModule {}
