import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import {
  generateText,
  generateObject,
  streamText,
  streamObject,
  type LanguageModel,
  type ModelMessage,
  type FlexibleSchema,
} from 'ai';
import { z } from 'zod';
import { LlmBudgetService } from '@/llm/llm-budget.service';
import { LlmConfigService } from '@/llm/llm-config.service';
import { priceFor } from '@/llm/llm-pricing';
import { OutboundAuditService } from '@/llm/outbound-audit.service';
import { OcrService, type OcrSource } from '@/ocr/ocr.service';
import { createAdapter } from './providers/provider.factory';
import type { LlmProviderKind } from './providers/provider.types';

// ── Schemas ──────────────────────────────────────────────────────────────────

export const cvSummarySchema = z.object({
  keySkills: z
    .array(z.string())
    .describe('Programming languages, frameworks, tools, and domain skills'),
  experienceYears: z
    .number()
    .nullable()
    .describe('Total years of professional experience, null if unclear'),
  education: z.array(
    z.object({
      degree: z.string(),
      institution: z.string(),
      year: z.string().nullable(),
    }),
  ),
  languages: z.array(z.string()).describe('Human languages spoken (e.g. English, Vietnamese)'),
  achievements: z.array(z.string()).describe('Notable professional achievements'),
  rawSummary: z.string().describe('2-3 sentence professional summary of the candidate'),
});

export type CvSummaryResult = z.infer<typeof cvSummarySchema>;

export const INTERVIEW_CATEGORIES = [
  'technical',
  'behavioral',
  'situational',
  'culture_fit',
] as const;
export type InterviewCategory = (typeof INTERVIEW_CATEGORIES)[number];

const interviewQuestionSchema = z.object({
  category: z.enum(INTERVIEW_CATEGORIES),
  question: z.string(),
  rationale: z.string().describe('Why this question is relevant for this specific candidate'),
});

export const interviewQuestionsSchema = z.object({
  questions: z.array(interviewQuestionSchema),
});

export type InterviewQuestionsResult = z.infer<typeof interviewQuestionsSchema>;

function buildQuestionsSchemaForCount(count: number) {
  return z.object({
    questions: z.array(interviewQuestionSchema).length(count),
  });
}

export const candidateFitSchema = z.object({
  matchScore: z.number().min(0).max(100).describe('Overall fit score 0–100'),
  strengths: z.array(z.string()).describe('Key candidate strengths matching the role'),
  gaps: z.array(z.string()).describe('Missing skills or experience gaps'),
  recommendation: z.enum(['strong_fit', 'good_fit', 'partial_fit', 'poor_fit']),
  summary: z.string().describe('2-3 sentence honest assessment'),
});

export type CandidateFitResult = z.infer<typeof candidateFitSchema>;

// ── Interfaces ────────────────────────────────────────────────────────────────

interface UsageShape {
  inputTokens: number;
  outputTokens: number;
}

interface RunObjectOpts<T> {
  schema: FlexibleSchema<T>;
  messages?: ModelMessage[];
  prompt?: string;
  system?: string;
  abortSignal?: AbortSignal;
}

interface RunTextOpts {
  messages: ModelMessage[];
  system?: string;
}

export type VisionMode = 'multimodal' | 'ocr-first';

function extractBalancedFrom(
  text: string,
  start: number,
  opener: string,
  closer: string,
): string | null {
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < text.length; i += 1) {
    const char = text[i];

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (char === '\\') {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }

    if (char === '"') {
      inString = true;
    } else if (char === opener) {
      depth += 1;
    } else if (char === closer) {
      depth -= 1;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }

  return null;
}

function extractBalancedJson(text: string): string | null {
  // Prefer `{` over `[` because our structured-output schemas are objects.
  // Searching for `[` first would swallow leading prose like "See [ref]:
  // {...}" and return "[ref]" as the candidate.
  const braceStart = text.indexOf('{');
  const bracketStart = text.indexOf('[');

  if (braceStart >= 0) {
    const matched = extractBalancedFrom(text, braceStart, '{', '}');
    if (matched) return matched;
  }

  if (bracketStart >= 0) {
    const matched = extractBalancedFrom(text, bracketStart, '[', ']');
    if (matched) return matched;
  }

  return null;
}

function parseableJson(text: string): string | null {
  let trimmed = text.trim();
  if (!trimmed) return null;
  // HR-44: some gateways emit JSON with trailing commas before `}` / `]`,
  // which is invalid JSON but valid JS. Strip them before parsing so a model
  // reply like {"a":1,} still parses instead of failing repair.
  trimmed = trimmed.replace(/,(\s*[}\]])/g, '$1');

  try {
    JSON.parse(trimmed);
    return trimmed;
  } catch {
    return null;
  }
}

export async function repairGeneratedJson({ text }: { text: string }): Promise<string | null> {
  const candidates = [
    text,
    ...Array.from(text.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi), (match) => match[1] ?? ''),
  ];

  for (const candidate of candidates) {
    const direct = parseableJson(candidate);
    if (direct) return direct;

    const balanced = extractBalancedJson(candidate);
    if (!balanced) continue;

    const parsed = parseableJson(balanced);
    if (parsed) return parsed;
  }

  return null;
}

@Injectable()
export class LlmService {
  private readonly logger = new Logger(LlmService.name);

  constructor(
    private readonly budget: LlmBudgetService,
    private readonly audit: OutboundAuditService,
    private readonly ocr: OcrService,
    private readonly llmConfig: LlmConfigService,
  ) {}

  // ── Model accessors (system/cron contexts — no budget enforcement) ───
  async fastModel(): Promise<LanguageModel> {
    await this.assertConfigured();
    const config = await this.llmConfig.resolveActiveConfig();
    return this.buildModel(config.provider, config.fastModelId, config.apiKey, config.baseUrl);
  }

  async defaultModel(): Promise<LanguageModel> {
    await this.assertConfigured();
    const config = await this.llmConfig.resolveActiveConfig();
    return this.buildModel(config.provider, config.modelId, config.apiKey, config.baseUrl);
  }

  async modelName(fast = false): Promise<string> {
    const config = await this.llmConfig.resolveActiveConfig();
    const modelId = fast ? config.fastModelId : config.modelId;
    return `${config.provider}/${modelId}`;
  }

  visionMode(scope: 'default' | 'receipts' = 'default'): VisionMode {
    if (scope === 'receipts') {
      // Receipts deliberately default to multimodal even when LLM_VISION_MODE
      // is ocr-first, because spatial layout (logo position, total alignment)
      // is what makes receipt extraction accurate. Only an explicit override
      // flips the receipt pipeline.
      return process.env.LLM_VISION_MODE_RECEIPTS === 'ocr-first' ? 'ocr-first' : 'multimodal';
    }
    return process.env.LLM_VISION_MODE === 'ocr-first' ? 'ocr-first' : 'multimodal';
  }

  // Pre-OCR helper. When ocr-first mode is active, extract text via OcrService
  // and return it so the caller can send a cheap text-only prompt to the LLM
  // instead of multimodal. Returns null when staying in multimodal mode.
  async maybeOcrFirst(
    buffer: Buffer,
    contentType: string,
    scope: 'default' | 'receipts' = 'default',
  ): Promise<{ text: string; source: OcrSource; confidence: number } | null> {
    if (this.visionMode(scope) !== 'ocr-first') return null;
    const result = await this.ocr.extractText(buffer, contentType);
    return result;
  }

  // ── Budget-enforced runners (user-facing) ────────────────────────────
  async runObjectFast<T>(actorId: string, opts: RunObjectOpts<T>): Promise<{ object: T }> {
    const config = await this.llmConfig.resolveActiveConfig();
    return this.runObject(actorId, config.fastModelId, opts);
  }

  async runObjectDefault<T>(actorId: string, opts: RunObjectOpts<T>): Promise<{ object: T }> {
    const config = await this.llmConfig.resolveActiveConfig();
    return this.runObject(actorId, config.modelId, opts);
  }

  // Streaming structured-object wrapper. Returns a partialObjectStream so the
  // caller can pipe incremental partial objects to SSE. The `settled` Promise
  // resolves once the stream completes and usage has been recorded.
  async runObjectStreamFast<T>(
    actorId: string,
    opts: RunObjectOpts<T>,
  ): Promise<{
    partialObjectStream: AsyncIterable<Partial<T>>;
    // The schema-validated final object. partialObjectStream is explicitly NOT
    // validated by the SDK, and strict structured-output backends often wrap the
    // JSON in markdown fences or prose so no partial ever parses cleanly. Callers
    // must build their final result from this promise (repaired + validated),
    // not from the last partial, or they get an empty object on those backends.
    object: Promise<T>;
    settled: Promise<void>;
  }> {
    await this.assertConfigured();
    await this.budget.assertWithinBudget(actorId);

    const resolvedConfig = await this.llmConfig.resolveActiveConfig();
    const model = this.buildModel(
      resolvedConfig.provider,
      resolvedConfig.fastModelId,
      resolvedConfig.apiKey,
      resolvedConfig.baseUrl,
    );
    const providerKind = resolvedConfig.provider;
    const modelId = resolvedConfig.fastModelId;
    const startedAt = Date.now();

    const abortSignalOpt = opts.abortSignal ? { abortSignal: opts.abortSignal } : {};
    let stream: ReturnType<typeof streamObject>;
    try {
      if (opts.messages) {
        stream = streamObject({
          model,
          schema: opts.schema,
          messages: opts.messages,
          experimental_repairText: repairGeneratedJson,
          ...(opts.system ? { system: opts.system } : {}),
          ...abortSignalOpt,
        });
      } else if (opts.prompt) {
        stream = streamObject({
          model,
          schema: opts.schema,
          prompt: opts.prompt,
          experimental_repairText: repairGeneratedJson,
          ...(opts.system ? { system: opts.system } : {}),
          ...abortSignalOpt,
        });
      } else {
        throw new Error('runObjectStreamFast requires either `messages` or `prompt`');
      }
    } catch (err) {
      await this.audit.recordFailure({
        provider: providerKind,
        operation: 'llm.streamObject',
        actorUserId: actorId,
        modelId,
        latencyMs: Date.now() - startedAt,
        error: err,
      });
      throw err;
    }

    const budget = this.budget;
    const logger = this.logger;
    const audit = this.audit;

    const settled = (async () => {
      try {
        const usage = await stream.usage;
        const normalised = normaliseUsage(usage);
        await audit.recordSuccess({
          provider: providerKind,
          operation: 'llm.streamObject',
          actorUserId: actorId,
          modelId,
          latencyMs: Date.now() - startedAt,
          inputTokens: normalised.inputTokens,
          outputTokens: normalised.outputTokens,
          costCents: priceFor(modelId, normalised),
        });
        await budget.recordUsage(actorId, modelId, normalised);
      } catch (err) {
        await audit.recordFailure({
          provider: providerKind,
          operation: 'llm.streamObject',
          actorUserId: actorId,
          modelId,
          latencyMs: Date.now() - startedAt,
          error: err,
        });
        logger.warn({ err, actorId }, 'failed to record streaming object usage');
      }
    })();

    // The SDK's StreamObjectResult is generic over its own inferred shape, not
    // our caller-supplied T, so it can't be narrowed here — schema validation
    // still happens at runtime inside the SDK. Same rationale as the pre-existing
    // partialObjectStream cast.
    return {
      partialObjectStream: stream.partialObjectStream as unknown as AsyncIterable<Partial<T>>,
      object: stream.object as unknown as Promise<T>,
      settled,
    };
  }

  // Streaming wrapper. Returns the textStream straight from the SDK so the
  // caller can pipe to SSE. The `usage` Promise resolves once the stream
  // completes — caller must await it to record budget.
  async runStreamDefault(
    actorId: string,
    opts: RunTextOpts,
  ): Promise<{
    textStream: AsyncIterable<string>;
    settled: Promise<void>;
  }> {
    await this.assertConfigured();
    await this.budget.assertWithinBudget(actorId);

    const resolvedConfig = await this.llmConfig.resolveActiveConfig();
    const model = this.buildModel(
      resolvedConfig.provider,
      resolvedConfig.modelId,
      resolvedConfig.apiKey,
      resolvedConfig.baseUrl,
    );
    const providerKind = resolvedConfig.provider;
    const modelId = resolvedConfig.modelId;
    const startedAt = Date.now();

    let stream: ReturnType<typeof streamText>;
    try {
      stream = streamText({ model, ...opts });
    } catch (err) {
      await this.audit.recordFailure({
        provider: providerKind,
        operation: 'llm.streamText',
        actorUserId: actorId,
        modelId,
        latencyMs: Date.now() - startedAt,
        error: err,
      });
      throw err;
    }

    const budget = this.budget;
    const logger = this.logger;
    const audit = this.audit;

    const settled = (async () => {
      try {
        const usage = await stream.usage;
        const normalised = {
          inputTokens: usage.inputTokens ?? 0,
          outputTokens: usage.outputTokens ?? 0,
        };
        await audit.recordSuccess({
          provider: providerKind,
          operation: 'llm.streamText',
          actorUserId: actorId,
          modelId,
          latencyMs: Date.now() - startedAt,
          inputTokens: normalised.inputTokens,
          outputTokens: normalised.outputTokens,
          costCents: priceFor(modelId, normalised),
        });
        await budget.recordUsage(actorId, modelId, normalised);
      } catch (err) {
        await audit.recordFailure({
          provider: providerKind,
          operation: 'llm.streamText',
          actorUserId: actorId,
          modelId,
          latencyMs: Date.now() - startedAt,
          error: err,
        });
        logger.warn({ err, actorId }, 'failed to record streaming usage');
      }
    })();

    return { textStream: stream.textStream, settled };
  }

  // ── Existing public methods (refactored to accept actorId) ───────────
  async summarizeCv(
    actorId: string,
    fileBuffer: Buffer,
    contentType: string,
  ): Promise<CvSummaryResult> {
    await this.assertConfigured();
    await this.budget.assertWithinBudget(actorId);

    const resolvedConfig = await this.llmConfig.resolveActiveConfig();
    const model = this.buildModel(
      resolvedConfig.provider,
      resolvedConfig.modelId,
      resolvedConfig.apiKey,
      resolvedConfig.baseUrl,
    );
    const providerKind = resolvedConfig.provider;
    const modelId = resolvedConfig.modelId;

    const instruction = `Extract structured information from this CV/resume. Return ONLY a JSON object with:
- keySkills: array of skill strings
- experienceYears: total years as a number, or null if unclear
- education: array of {degree, institution, year} objects
- languages: human languages spoken
- achievements: notable achievement strings
- rawSummary: 2-3 sentence professional summary

Return ONLY the JSON object with no markdown fences or extra text.`;

    const ocrFirst = await this.maybeOcrFirst(fileBuffer, contentType);
    const messages: ModelMessage[] = ocrFirst
      ? [{ role: 'user', content: `${instruction}\n\nCV text:\n${ocrFirst.text}` }]
      : this.buildFileMessages(fileBuffer, contentType, instruction);

    const startedAt = Date.now();
    let text: string;
    let usage: unknown;
    try {
      const result = await generateText({ model, messages });
      text = result.text;
      usage = result.usage;
    } catch (err) {
      await this.audit.recordFailure({
        provider: providerKind,
        operation: 'llm.generateText',
        actorUserId: actorId,
        modelId,
        latencyMs: Date.now() - startedAt,
        error: err,
        metadata: {
          feature: 'cv_summary',
          contentType,
          visionMode: ocrFirst ? 'ocr-first' : 'multimodal',
        },
      });
      throw err;
    }
    const usageTokens = normaliseUsage(usage);
    await this.audit.recordSuccess({
      provider: providerKind,
      operation: 'llm.generateText',
      actorUserId: actorId,
      modelId,
      latencyMs: Date.now() - startedAt,
      inputTokens: usageTokens.inputTokens,
      outputTokens: usageTokens.outputTokens,
      costCents: priceFor(modelId, usageTokens),
      metadata: {
        feature: 'cv_summary',
        contentType,
        visionMode: ocrFirst ? 'ocr-first' : 'multimodal',
      },
    });
    await this.budget.recordUsage(actorId, modelId, usageTokens);

    const jsonMatch = text.match(/\{[\s\S]*\}/);
    const jsonText = jsonMatch ? jsonMatch[0] : text;

    let partial: Record<string, unknown>;
    try {
      partial = JSON.parse(jsonText) as Record<string, unknown>;
    } catch {
      this.logger.warn('LLM returned non-JSON output; falling back to raw text summary');
      return {
        keySkills: [],
        experienceYears: null,
        education: [],
        languages: [],
        achievements: [],
        rawSummary: text.slice(0, 500),
      };
    }

    const strict = cvSummarySchema.safeParse(partial);
    if (strict.success) return strict.data;

    this.logger.warn('Zod validation failed, using partial extraction');
    return cvSummarySchema.parse({
      keySkills: Array.isArray(partial['keySkills']) ? partial['keySkills'] : [],
      experienceYears:
        typeof partial['experienceYears'] === 'number' ? partial['experienceYears'] : null,
      education: Array.isArray(partial['education']) ? partial['education'] : [],
      languages: Array.isArray(partial['languages']) ? partial['languages'] : [],
      achievements: Array.isArray(partial['achievements']) ? partial['achievements'] : [],
      rawSummary:
        typeof partial['rawSummary'] === 'string' ? partial['rawSummary'] : text.slice(0, 500),
    });
  }

  // Streaming variant of summarizeCv. Returns a partialObjectStream so the
  // controller can pipe incremental cvSummarySchema partials to SSE. Usage and
  // budget are recorded via the settled Promise (same pattern as runObjectStreamFast).
  // An optional abortSignal is forwarded to the underlying streamObject call so
  // timeout and client-disconnect aborts propagate cleanly to the provider.
  async summarizeCvStream(
    actorId: string,
    fileBuffer: Buffer,
    contentType: string,
    abortSignal?: AbortSignal,
  ): Promise<{
    partialObjectStream: AsyncIterable<Partial<CvSummaryResult>>;
    object: Promise<CvSummaryResult>;
    settled: Promise<void>;
  }> {
    const schema = cvSummarySchema as unknown as FlexibleSchema<CvSummaryResult>;
    const instruction = `Extract structured information from this CV/resume. Return ONLY a JSON object with:
- keySkills: array of skill strings
- experienceYears: total years as a number, or null if unclear
- education: array of {degree, institution, year} objects
- languages: human languages spoken
- achievements: notable achievement strings
- rawSummary: 2-3 sentence professional summary`;

    const ocrFirst = await this.maybeOcrFirst(fileBuffer, contentType);
    if (ocrFirst) {
      return this.runObjectStreamFast<CvSummaryResult>(actorId, {
        schema,
        prompt: `${instruction}\n\nCV text:\n${ocrFirst.text}`,
        abortSignal,
      });
    }

    // Prefer a PDF's embedded text layer over a multimodal attachment: not every
    // active backend accepts native PDF file parts (strict openai-compatible
    // proxies silently drop them, so the model sees no CV). A text prompt works
    // on every backend; multimodal stays the fallback for image-only PDFs.
    if (contentType === 'application/pdf') {
      const pdfText = await this.ocr.extractPdfText(fileBuffer);
      if (pdfText) {
        return this.runObjectStreamFast<CvSummaryResult>(actorId, {
          schema,
          prompt: `${instruction}\n\nCV text:\n${pdfText}`,
          abortSignal,
        });
      }

      // Image-only (scanned) PDF: send rendered PNG pages, not a PDF file part
      // (same shape as CvParserService.parseStream). The raw file part below
      // is the last resort when rendering is unavailable.
      const pages = await this.ocr.renderPdfPagesToPng(fileBuffer);
      if (pages.length > 0) {
        const messages: ModelMessage[] = [
          {
            role: 'user' as const,
            content: [
              ...pages.map((page) => ({
                type: 'image' as const,
                image: page.toString('base64'),
                mediaType: 'image/png' as const,
              })),
              { type: 'text' as const, text: instruction },
            ],
          },
        ];
        return this.runObjectStreamFast<CvSummaryResult>(actorId, {
          schema,
          messages,
          abortSignal,
        });
      }
    }

    const messages = this.buildFileMessages(fileBuffer, contentType, instruction);
    return this.runObjectStreamFast<CvSummaryResult>(actorId, { schema, messages, abortSignal });
  }

  async generateInterviewQuestions(
    actorId: string,
    cvSummary: CvSummaryResult,
    position: string,
    interviewType: InterviewCategory,
    count = 8,
  ): Promise<InterviewQuestionsResult> {
    const schema = buildQuestionsSchemaForCount(
      count,
    ) as unknown as FlexibleSchema<InterviewQuestionsResult>;

    const { object } = await this.runObjectFast<InterviewQuestionsResult>(actorId, {
      schema,
      prompt: `Generate exactly ${count} interview questions for a ${interviewType.replace('_', ' ')} interview for the "${position}" role.

Candidate profile:
- Skills: ${cvSummary.keySkills.join(', ') || 'not specified'}
- Experience: ${cvSummary.experienceYears != null ? `${cvSummary.experienceYears} years` : 'unknown'}
- Education: ${cvSummary.education.map((e) => `${e.degree} at ${e.institution}`).join('; ') || 'not specified'}
- Languages: ${cvSummary.languages.join(', ') || 'not specified'}
- Notable achievements: ${cvSummary.achievements.join('; ') || 'none listed'}
- Summary: ${cvSummary.rawSummary}

Each question must be tagged with one of: technical, behavioral, situational, culture_fit. Tailor to this candidate's background.`,
    });

    return object;
  }

  async scoreCandidateFit(
    actorId: string,
    cvSummary: CvSummaryResult,
    jobDescription: string,
    position: string,
  ): Promise<CandidateFitResult> {
    const fitSchema = candidateFitSchema as unknown as FlexibleSchema<CandidateFitResult>;
    const { object } = await this.runObjectFast<CandidateFitResult>(actorId, {
      schema: fitSchema,
      prompt: `Evaluate how well this candidate fits the "${position}" role.

Job Description:
${jobDescription}

Candidate Profile:
- Skills: ${cvSummary.keySkills.join(', ') || 'not specified'}
- Experience: ${cvSummary.experienceYears != null ? `${cvSummary.experienceYears} years` : 'unknown'}
- Education: ${cvSummary.education.map((e) => `${e.degree} at ${e.institution}`).join('; ') || 'not specified'}
- Languages: ${cvSummary.languages.join(', ') || 'not specified'}
- Achievements: ${cvSummary.achievements.join('; ') || 'none listed'}
- Summary: ${cvSummary.rawSummary}

Provide an honest, evidence-based assessment.`,
    });

    return object;
  }

  // ── Internals ────────────────────────────────────────────────────────
  private async runObject<T>(
    actorId: string,
    modelId: string,
    opts: RunObjectOpts<T>,
  ): Promise<{ object: T }> {
    await this.assertConfigured();
    await this.budget.assertWithinBudget(actorId);

    const resolvedConfig = await this.llmConfig.resolveActiveConfig();
    const model = this.buildModel(
      resolvedConfig.provider,
      modelId,
      resolvedConfig.apiKey,
      resolvedConfig.baseUrl,
    );
    const providerKind = resolvedConfig.provider;
    const startedAt = Date.now();

    // generateObject's overloads insist that exactly one of `messages` or
    // `prompt` is provided, and TS can't narrow that through a conditional
    // spread, so we branch explicitly. Returned object is cast to T because
    // the SDK can't statically prove FlexibleSchema<T> matches its constraint
    // when T is itself a generic — Zod still validates at runtime via schema.
    let result: { object: unknown; usage: unknown };
    try {
      if (opts.messages) {
        result = await generateObject({
          model,
          schema: opts.schema,
          messages: opts.messages,
          experimental_repairText: repairGeneratedJson,
          ...(opts.system ? { system: opts.system } : {}),
        });
      } else if (opts.prompt) {
        result = await generateObject({
          model,
          schema: opts.schema,
          prompt: opts.prompt,
          experimental_repairText: repairGeneratedJson,
          ...(opts.system ? { system: opts.system } : {}),
        });
      } else {
        throw new Error('runObject requires either `messages` or `prompt`');
      }
    } catch (err) {
      await this.audit.recordFailure({
        provider: providerKind,
        operation: 'llm.generateObject',
        actorUserId: actorId,
        modelId,
        latencyMs: Date.now() - startedAt,
        error: err,
        metadata: { inputMode: opts.messages ? 'messages' : 'prompt' },
      });
      throw err;
    }

    const usage = normaliseUsage(result.usage);
    await this.audit.recordSuccess({
      provider: providerKind,
      operation: 'llm.generateObject',
      actorUserId: actorId,
      modelId,
      latencyMs: Date.now() - startedAt,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      costCents: priceFor(modelId, usage),
      metadata: { inputMode: opts.messages ? 'messages' : 'prompt' },
    });
    await this.budget.recordUsage(actorId, modelId, usage);
    return { object: result.object as T };
  }

  private async assertConfigured(): Promise<void> {
    const configured = await this.llmConfig.isConfigured();
    if (!configured) {
      throw new ServiceUnavailableException(
        'AI service not configured: set LLM_API_KEY or configure via admin/llm-config.',
      );
    }
  }

  /**
   * Build a LanguageModel for the given provider kind and model ID.
   * Zero brand branching in LlmService — all dispatch goes through the factory.
   */
  private buildModel(
    provider: LlmProviderKind,
    modelId: string,
    apiKey: string,
    baseUrl?: string,
  ): LanguageModel {
    const adapter = createAdapter(provider, { apiKey, baseUrl });
    return adapter.createModel(modelId);
  }

  private buildFileMessages(
    fileBuffer: Buffer,
    contentType: string,
    instruction: string,
  ): ModelMessage[] {
    const base64 = fileBuffer.toString('base64');

    if (contentType === 'application/pdf') {
      return [
        {
          role: 'user' as const,
          content: [
            { type: 'file' as const, data: base64, mediaType: 'application/pdf' },
            { type: 'text' as const, text: instruction },
          ],
        },
      ];
    }

    if (contentType.startsWith('image/')) {
      return [
        {
          role: 'user' as const,
          content: [
            { type: 'image' as const, image: base64, mediaType: contentType as `image/${string}` },
            { type: 'text' as const, text: instruction },
          ],
        },
      ];
    }

    // Fallback: plain text prompt for unsupported formats
    return [
      { role: 'user' as const, content: `I have a CV file (${contentType}).\n\n${instruction}` },
    ];
  }
}

// SDK usage shape varies slightly across providers — collapse to our minimal
// {inputTokens, outputTokens} contract with safe defaults.
function normaliseUsage(usage: unknown): UsageShape {
  const u = (usage ?? {}) as { inputTokens?: number; outputTokens?: number };
  return {
    inputTokens: Number(u.inputTokens ?? 0),
    outputTokens: Number(u.outputTokens ?? 0),
  };
}
