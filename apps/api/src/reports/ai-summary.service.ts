import { Injectable } from '@nestjs/common';
import { generateText } from 'ai';
import { LlmService } from '@/llm/llm.service';
import type { ClaimAggregation } from '@/reports/aggregate.service';

@Injectable()
export class AiSummaryService {
  constructor(private readonly llm: LlmService) {}

  async monthlySummary(data: ClaimAggregation): Promise<string> {
    const { text } = await generateText({
      model: await this.llm.fastModel(),
      prompt: `Write a concise monthly expense report summary for HR finance. Three to four sentences only. Highlight anomalies (high category spend, low approval rate, many flagged claims) — never invent numbers. No filler, no header.

Period: ${data.period}
Total approved amount: ${data.totalApprovedAmount.toLocaleString()}
Approved claim count: ${data.totalApprovedCount} of ${data.totalAllCount}
Approval rate: ${data.approvalRate.toFixed(1)}%
Flagged or rejected: ${data.flagged}
Top categories: ${JSON.stringify(data.byCategory.slice(0, 5))}
Top spenders: ${JSON.stringify(data.topSpenders.slice(0, 3).map((s) => ({ name: s.fullName, total: s.total })))}`,
    });
    return text.trim();
  }
}
