import { Body, Controller, HttpCode, Logger, Post, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiTags } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import type { Response } from 'express';
import { streamText, type ModelMessage } from 'ai';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import type { AppRole } from '@/hr/roles.decorator';
import type { AuthedRequest } from '@/common/effective-roles';
import { LlmService } from '@/llm/llm.service';
import { OutboundAuditService } from '@/llm/outbound-audit.service';
import { FeatureGuideService } from '@/feature-guide/feature-guide.service';
import { ExecuteAgentActionDto, parseAgentActionLine } from '@/feature-guide/agent-actions';
import { FeatureGuideActionsService } from '@/feature-guide/feature-guide-actions.service';
import { Throttle, minutes } from '@nestjs/throttler';

const CHAT_ROLES = ['user', 'assistant'] as const;
type ChatRole = (typeof CHAT_ROLES)[number];

type StreamProgressStep =
  | 'Analyzing request'
  | 'Checking accessible HR features'
  | 'Drafting response';

/**
 * Parses a single line from the text stream.
 * Returns either a prefill event or a delta event.
 */
export function parseStreamLine(
  line: string,
):
  | { type: 'prefill'; data: object }
  | { type: 'action'; data: object }
  | { type: 'delta'; text: string } {
  const action = parseAgentActionLine(line);
  if (action) return { type: 'action', data: action };

  // Trim leading whitespace for the check, but preserve original for delta fallback
  const trimmed = line.trimStart();
  if (trimmed.startsWith('PREFILL:')) {
    const jsonStr = trimmed.slice('PREFILL:'.length);
    try {
      const parsed = JSON.parse(jsonStr);
      return { type: 'prefill', data: parsed };
    } catch {
      // Malformed JSON - fall back to emitting as regular delta
      return { type: 'delta', text: line };
    }
  }
  return { type: 'delta', text: line };
}

export class ChatMessageDto {
  @ApiProperty({ enum: CHAT_ROLES })
  @IsString()
  @IsIn(CHAT_ROLES as unknown as string[])
  role!: ChatRole;

  @ApiProperty({ example: 'How do I submit a reimbursement?' })
  @IsString()
  @MaxLength(4_000)
  content!: string;
}

export class FeatureGuideChatDto {
  @ApiProperty({ type: [ChatMessageDto] })
  @IsArray()
  @ArrayMaxSize(40)
  @ValidateNested({ each: true })
  @Type(() => ChatMessageDto)
  messages!: ChatMessageDto[];

  @ApiProperty({
    example: 'reimbursement.new',
    required: false,
    description: 'Route key of the screen the user is currently on.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  currentRoute?: string;
}

function writeProgress(res: Response, progress: StreamProgressStep): void {
  res.write(`data: ${JSON.stringify({ progress })}\n\n`);
}

@ApiTags('feature-guide')
@ApiBearerAuth()
@Controller('feature-guide')
@UseGuards(JwtAuthGuard)
export class FeatureGuideController {
  private readonly logger = new Logger(FeatureGuideController.name);

  constructor(
    private readonly featureGuide: FeatureGuideService,
    private readonly llmService: LlmService,
    private readonly audit: OutboundAuditService,
    private readonly actions: FeatureGuideActionsService,
  ) {}

  /**
   * Streams the assistant's reply as Server-Sent Events.
   *
   * Wire format (one event per token chunk):
   *   data: {"delta":"...text..."}
   *
   * Terminal events:
   *   data: {"done":true}
   *   data: {"error":"..."}
   */
  @Throttle({ medium: { limit: 10, ttl: minutes(1) } })
  @Post('chat')
  async chat(
    @Req() req: AuthedRequest,
    @Body() dto: FeatureGuideChatDto,
    @Res() res: Response,
  ): Promise<void> {
    const effectiveRoles: AppRole[] = [req.user.role, ...(req.user.extraRoles ?? [])];

    const { systemPrompt, accessibleRouteKeys } = this.featureGuide.buildPrompt({
      effectiveRoles,
      currentRouteKey: dto.currentRoute,
    });

    this.logger.log({
      event: 'feature_guide_chat',
      userId: req.user.id,
      roles: effectiveRoles,
      currentRoute: dto.currentRoute ?? null,
      messageCount: dto.messages.length,
      accessibleCount: accessibleRouteKeys.length,
    });

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const t0 = Date.now();

    try {
      writeProgress(res, 'Analyzing request');
      const modelMessages: ModelMessage[] = dto.messages.map((message) => ({
        role: message.role,
        content: message.content,
      }));

      writeProgress(res, 'Checking accessible HR features');
      const result = streamText({
        model: await this.llmService.defaultModel(),
        system: systemPrompt,
        messages: modelMessages,
      });

      writeProgress(res, 'Drafting response');

      // Buffer to accumulate characters until we have a complete line (ending with \n)
      let lineBuffer = '';

      for await (const chunk of result.textStream) {
        lineBuffer += chunk;

        // Process complete lines
        let newlineIndex;
        while ((newlineIndex = lineBuffer.indexOf('\n')) !== -1) {
          const line = lineBuffer.slice(0, newlineIndex + 1);
          lineBuffer = lineBuffer.slice(newlineIndex + 1);

          if (line.length === 0) continue;

          const parsed = parseStreamLine(line);
          if (parsed.type === 'prefill') {
            res.write(`data: ${JSON.stringify({ prefill: parsed.data })}\n\n`);
          } else if (parsed.type === 'action') {
            res.write(`data: ${JSON.stringify({ action: parsed.data })}\n\n`);
          } else {
            res.write(`data: ${JSON.stringify({ delta: parsed.text })}\n\n`);
          }
        }
      }

      // Flush any remaining content in the buffer (no trailing newline)
      if (lineBuffer.length > 0) {
        const parsed = parseStreamLine(lineBuffer);
        if (parsed.type === 'prefill') {
          res.write(`data: ${JSON.stringify({ prefill: parsed.data })}\n\n`);
        } else if (parsed.type === 'action') {
          res.write(`data: ${JSON.stringify({ action: parsed.data })}\n\n`);
        } else {
          res.write(`data: ${JSON.stringify({ delta: parsed.text })}\n\n`);
        }
      }

      res.write(`data: ${JSON.stringify({ done: true })}\n\n`);

      const usage = await result.usage;
      await this.audit.recordSuccess({
        provider: 'feature_guide',
        operation: 'feature_guide_chat',
        actorUserId: req.user.id,
        modelId: await this.llmService.modelName(false),
        latencyMs: Date.now() - t0,
        inputTokens: usage.inputTokens ?? null,
        outputTokens: usage.outputTokens ?? null,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'unknown error';
      this.logger.error({ event: 'feature_guide_chat_error', userId: req.user.id, error: message });
      await this.audit.recordFailure({
        provider: 'feature_guide',
        operation: 'feature_guide_chat',
        actorUserId: req.user.id,
        modelId: await this.llmService.modelName(false),
        latencyMs: Date.now() - t0,
        error,
      });
      // Internal/provider error detail stays in the log + audit trail; the
      // client only gets a generic message (ISO 27001 A.14.2 / security.md).
      res.write(
        `data: ${JSON.stringify({ error: 'The assistant is unavailable right now. Please try again.' })}\n\n`,
      );
    } finally {
      res.end();
    }
  }

  @Throttle({ medium: { limit: 10, ttl: minutes(1) } })
  @Post('actions/execute')
  @HttpCode(200)
  async executeAction(@Req() req: AuthedRequest, @Body() dto: ExecuteAgentActionDto) {
    return this.actions.execute(req, dto);
  }
}
