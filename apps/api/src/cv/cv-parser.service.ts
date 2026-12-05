import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { type FlexibleSchema, type ModelMessage } from 'ai';
import mammoth from 'mammoth';
import { z } from 'zod';
import { LlmService } from '@/llm/llm.service';
import { MAX_RENDERED_PDF_PAGES, OcrService, type OcrSource } from '@/ocr/ocr.service';

const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

// Single source of truth for the extraction instruction. The openai-compatible
// gateway does not enforce the Zod schema, so we spell out the EXACT flat
// target shape to minimise field-name drift (still normalised defensively by
// normaliseCandidateAliases before parsing).
const CV_EXTRACTION_INSTRUCTION =
  `Extract the candidate profile from this CV. The CV may be Vietnamese, Indonesian, English, or mixed. Date formats vary (dd/mm/yyyy is common in VN/ID — normalise to ISO when possible). Be precise — never invent skills, employers, or degrees that are not explicitly written.\n\n` +
  `Return a FLAT JSON object (no "candidate" wrapper) with EXACTLY these keys: fullName, email, phone, location, positionApplied, summary, skills[], experience[{company, role, startDate, endDate, description}], education[{institution, degree, year}], languages. Use [] for empty arrays and null for unknown scalars. Do not add other keys.`;

type CvAttachment =
  | { type: 'file'; data: string; mediaType: 'application/pdf' }
  | { type: 'image'; image: string; mediaType: `image/${string}` };

// Optional fields use `.nullable()` (not `.optional()`) so the JSON schema
// emitted to the LLM lists every property in `required` with `type: [T, "null"]`.
// Some strict structured-output backends (e.g. Azure OpenAI via OpenRouter)
// reject schemas where `properties` keys are absent from `required`.
export const cvCandidateSchema = z.object({
  fullName: z.string(),
  email: z.string(),
  phone: z.string().nullable(),
  location: z.string().nullable(),
  positionApplied: z.string().nullable(),
  summary: z.string().nullable(),
  skills: z.array(z.string()),
  experience: z.array(
    z.object({
      company: z.string(),
      role: z.string(),
      startDate: z.string().nullable(),
      endDate: z.string().nullable(),
      description: z.string().nullable(),
    }),
  ),
  education: z.array(
    z.object({
      institution: z.string(),
      degree: z.string(),
      year: z.string().nullable(),
    }),
  ),
  languages: z.array(z.string()).nullable(),
});

export type ParsedCv = z.infer<typeof cvCandidateSchema>;

export interface CvParseResult extends ParsedCv {
  rawText: string;
  ocrSource: OcrSource;
  ocrConfidence: number;
}

// Fields surfaced in SSE partial/done events. rawText is intentionally excluded
// to avoid streaming raw CV content to the browser (spec requirement).
export type CvStreamPartial = Pick<
  ParsedCv,
  'fullName' | 'email' | 'phone' | 'positionApplied' | 'skills' | 'summary'
>;

// Stable machine step codes for the CV scan SSE status timeline.
export type CvScanStep =
  | 'upload_received'
  | 'validating_file'
  | 'extracting_text'
  | 'reading_document'
  | 'analyzing_profile'
  | 'finalizing_candidate'
  | 'completed';

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function stringArrayOrEmpty(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.trim())
      .filter(Boolean);
  }
  if (typeof value === 'string' && value.trim()) {
    return value
      .split(/[,;\n]/)
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return [];
}

function firstString(source: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const value = stringOrNull(source[key]);
    if (value) return value;
  }
  return null;
}

function firstArray(source: Record<string, unknown>, keys: string[]): unknown[] {
  for (const key of keys) {
    const value = source[key];
    if (Array.isArray(value) && value.length > 0) return value;
  }
  return [];
}

export function normaliseCandidateAliases(value: unknown): ParsedCv | null {
  const wrapper = asRecord(value);
  if (!wrapper) return null;

  // The openai-compatible gateway does not enforce the Zod schema, so the model
  // sometimes nests the candidate under a top-level `{candidate: {...}}` (or
  // `{data}`/`{result}`) wrapper. Merge any such wrapper's keys up onto the
  // root so the flat field lookups below find them. Top-level keys win on
  // conflict (an explicit root field is more reliable than a nested one).
  let source: Record<string, unknown> = wrapper;
  for (const wrapperKey of ['candidate', 'data', 'result']) {
    const inner = asRecord(wrapper[wrapperKey]);
    if (inner) {
      source = { ...inner, ...source };
    }
  }

  const experienceSource = firstArray(source, [
    'experience',
    'work_experience',
    'workExperience',
    'employment',
  ]);
  const experience = experienceSource.map((item) => {
    const row = asRecord(item) ?? {};
    return {
      company: firstString(row, ['company', 'employer', 'organization', 'organisation']) ?? '',
      role: firstString(row, ['role', 'title', 'position']) ?? '',
      startDate: firstString(row, ['startDate', 'start_date', 'from']) ?? null,
      endDate: firstString(row, ['endDate', 'end_date', 'to']) ?? null,
      description: firstString(row, ['description', 'details', 'summary']) ?? null,
    };
  });

  const education = Array.isArray(source['education'])
    ? source['education'].map((item) => {
        const row = asRecord(item) ?? {};
        return {
          institution: firstString(row, ['institution', 'school', 'university']) ?? '',
          degree: firstString(row, ['degree', 'qualification']) ?? '',
          year:
            firstString(row, ['year', 'graduationDate', 'graduation_date', 'graduationYear']) ??
            null,
        };
      })
    : [];

  const candidate = {
    fullName: firstString(source, ['fullName', 'full_name', 'name']) ?? '',
    email: firstString(source, ['email', 'emailAddress', 'email_address']) ?? '',
    phone: firstString(source, ['phone', 'phoneNumber', 'phone_number']) ?? null,
    location: firstString(source, ['location', 'address']) ?? null,
    positionApplied:
      firstString(source, [
        'positionApplied',
        'position_applied',
        'position',
        'headline',
        'jobTitle',
        'title',
      ]) ?? null,
    summary: firstString(source, ['summary', 'rawSummary', 'raw_summary']) ?? null,
    skills: stringArrayOrEmpty(source['skills']),
    experience,
    education,
    languages:
      source['languages'] === null || source['languages'] === undefined
        ? null
        : stringArrayOrEmpty(source['languages']),
  };

  const parsed = cvCandidateSchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

export function extractJsonObject(text: string): unknown | null {
  // HR-44: tolerate trailing commas before `}` / `]` so a model reply like
  // {"a":1,} still parses via repair instead of leaking as a cv_scan_no_object.
  const repairTrailingCommas = (s: string): string => s.replace(/,(\s*[}\]])/g, '$1');

  const candidates = [
    text,
    ...Array.from(text.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi), (match) => match[1] ?? ''),
  ];

  for (const candidate of candidates) {
    try {
      return JSON.parse(repairTrailingCommas(candidate.trim())) as unknown;
    } catch {
      // Try a balanced top-level object below.
    }

    const start = candidate.indexOf('{');
    if (start < 0) continue;
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < candidate.length; i += 1) {
      const char = candidate[i];
      if (escaped) {
        escaped = false;
        continue;
      }
      if (char === '\\') {
        escaped = inString;
        continue;
      }
      if (char === '"') {
        inString = !inString;
        continue;
      }
      if (inString) continue;
      if (char === '{') depth += 1;
      if (char === '}') {
        depth -= 1;
        if (depth === 0) {
          try {
            return JSON.parse(repairTrailingCommas(candidate.slice(start, i + 1))) as unknown;
          } catch {
            break;
          }
        }
      }
    }
  }

  return null;
}

function normaliseCandidateFromError(err: unknown): ParsedCv | null {
  const text = (err as { text?: unknown })?.text;
  if (typeof text !== 'string') return null;
  const json = extractJsonObject(text);
  return normaliseCandidateAliases(json);
}

// Append a directive to the trailing text part of a multimodal message list,
// preserving attachments. Used by the non-streaming fallback to nudge models
// that wrap their JSON in markdown fences / prose into returning a clean
// object on the second pass. Only UserModelMessage with array content is
// supported (the only shape parseStream produces today).
function appendDirectiveToMessages(messages: ModelMessage[], directive: string): ModelMessage[] {
  return messages.map((msg) => {
    if (msg.role !== 'user') return msg;
    const content = msg.content;
    if (typeof content === 'string') {
      return { ...msg, content: `${content}${directive}` };
    }
    const parts = [...content];
    let lastTextIdx = -1;
    for (let i = parts.length - 1; i >= 0; i -= 1) {
      if ((parts[i] as { type?: string }).type === 'text') {
        lastTextIdx = i;
        break;
      }
    }
    if (lastTextIdx >= 0) {
      const existing = parts[lastTextIdx] as { type: 'text'; text: string };
      parts[lastTextIdx] = { type: 'text', text: `${existing.text}${directive}` };
    } else {
      parts.push({ type: 'text', text: directive.trimStart() });
    }
    return { ...msg, content: parts };
  });
}

@Injectable()
export class CvParserService {
  private readonly logger = new Logger(CvParserService.name);

  constructor(
    private readonly ocr: OcrService,
    private readonly llm: LlmService,
  ) {}

  // actorId is the authenticated HR user — required so the LLM budget guard
  // can attribute the token cost correctly.
  async parse(actorId: string, buffer: Buffer, contentType: string): Promise<CvParseResult> {
    const schema = cvCandidateSchema as unknown as FlexibleSchema<ParsedCv>;
    const instruction = CV_EXTRACTION_INSTRUCTION;

    if (contentType === DOCX_MIME) {
      const docxText = await this.extractDocxText(buffer);
      if (!docxText) {
        throw new BadRequestException('Could not extract any text from the CV DOCX file.');
      }
      return this.parseText(actorId, schema, instruction, docxText, 'docx-text', 1);
    }

    // PDFs default to multimodal (the model reads layout natively) but can be
    // routed through Vision OCR by setting LLM_VISION_MODE=ocr-first to save
    // tokens.
    if (contentType === 'application/pdf') {
      const ocrFirst = await this.llm.maybeOcrFirst(buffer, contentType);
      if (ocrFirst) {
        return this.parseText(
          actorId,
          schema,
          instruction,
          ocrFirst.text,
          ocrFirst.source,
          ocrFirst.confidence,
        );
      }

      const direct = await this.tryDirectModelExtraction(
        actorId,
        schema,
        instruction,
        buffer,
        contentType,
        'PDF',
      );
      if (direct) {
        return direct;
      }

      const pdfText = await this.ocr.extractPdfText(buffer);
      if (pdfText) {
        return this.parseText(actorId, schema, instruction, pdfText, 'pdf-text', 1);
      }

      const renderedDirect = await this.tryRenderedPdfImageExtraction(
        actorId,
        schema,
        instruction,
        buffer,
      );
      if (renderedDirect) {
        return renderedDirect;
      }

      const ocr = await this.ocr.extractText(buffer, contentType);
      if (!ocr.text.trim()) {
        throw new BadRequestException('Could not extract any text from the CV PDF.');
      }

      return this.parseText(actorId, schema, instruction, ocr.text, ocr.source, ocr.confidence);
    }

    if (contentType.startsWith('image/')) {
      const ocrFirst = await this.llm.maybeOcrFirst(buffer, contentType);
      if (ocrFirst) {
        return this.parseText(
          actorId,
          schema,
          instruction,
          ocrFirst.text,
          ocrFirst.source,
          ocrFirst.confidence,
        );
      }

      const direct = await this.tryDirectModelExtraction(
        actorId,
        schema,
        instruction,
        buffer,
        contentType,
        'image',
      );
      if (direct) {
        return direct;
      }

      const ocr = await this.ocr.extractText(buffer, contentType);
      if (!ocr.text.trim()) {
        throw new BadRequestException('Could not extract any text from the CV file.');
      }

      return this.parseText(actorId, schema, instruction, ocr.text, ocr.source, ocr.confidence);
    }

    throw new BadRequestException(`Unsupported CV file type: ${contentType}`);
  }

  // Streaming CV scan. Emits:
  //   status events  — stable step codes for the client timeline
  //   partial events — progressive extraction of safe, non-PII candidate fields
  //   done event     — final structured candidate result (no rawText)
  //   error event    — generic safe code (cv_scan_failed); no raw text/stack/PII
  //
  // rawText and ocrSource are intentionally omitted from partial/done payloads
  // so raw CV text never reaches the browser.
  async *parseStream(
    actorId: string,
    buffer: Buffer,
    contentType: string,
    abortSignal?: AbortSignal,
  ): AsyncGenerator<
    | { type: 'status'; data: { step: CvScanStep } }
    | { type: 'partial'; data: CvStreamPartial }
    | { type: 'done'; data: CvStreamPartial & { location: string | null } }
    | { type: 'error'; data: { code: string; message: string } }
  > {
    yield { type: 'status', data: { step: 'upload_received' } };

    try {
      yield { type: 'status', data: { step: 'validating_file' } };

      const schema = cvCandidateSchema as unknown as FlexibleSchema<ParsedCv>;
      const instruction = CV_EXTRACTION_INSTRUCTION;

      let partialObjectStream: AsyncIterable<Partial<ParsedCv>>;
      // Definitely assigned alongside partialObjectStream/settled in every branch
      // that does not early-return; TS can't prove it because it's read after the
      // partial loop rather than inside it.
      let object!: Promise<ParsedCv>;
      let settled: Promise<void>;

      // Captured alongside the streaming call so the non-streaming fallback can
      // re-send the exact same input. Exactly one of these is set per branch
      // (matches runObjectStreamFast's mutually exclusive opts).
      let fallbackPrompt: string | undefined;
      let fallbackMessages: ModelMessage[] | undefined;

      if (contentType === DOCX_MIME) {
        yield { type: 'status', data: { step: 'extracting_text' } };
        const docxText = await this.extractDocxText(buffer);
        if (!docxText) {
          yield {
            type: 'error',
            data: { code: 'cv_scan_failed', message: 'Could not read the CV document.' },
          };
          return;
        }
        yield { type: 'status', data: { step: 'analyzing_profile' } };
        fallbackPrompt = `${instruction}\n\nCV text:\n${docxText}`;
        const result = await this.llm.runObjectStreamFast<ParsedCv>(actorId, {
          schema,
          prompt: fallbackPrompt,
          abortSignal,
        });
        partialObjectStream = result.partialObjectStream;
        object = result.object;
        settled = result.settled;
      } else if (contentType === 'application/pdf') {
        const ocrFirst = await this.llm.maybeOcrFirst(buffer, contentType);
        if (ocrFirst) {
          yield { type: 'status', data: { step: 'extracting_text' } };
          yield { type: 'status', data: { step: 'analyzing_profile' } };
          fallbackPrompt = `${instruction}\n\nCV text:\n${ocrFirst.text}`;
          const result = await this.llm.runObjectStreamFast<ParsedCv>(actorId, {
            schema,
            prompt: fallbackPrompt,
            abortSignal,
          });
          partialObjectStream = result.partialObjectStream;
          object = result.object;
          settled = result.settled;
        } else {
          // Chat-completions gateways (openai-compatible) silently drop PDF
          // `file` content parts, so render the PDF to PNG image parts — the
          // same multimodal shape the native-image branch below uses. If
          // rendering fails, fall back to locally extracted PDF text, and
          // finally to the terminal cv_scan_no_object condition (surfaced as
          // the safe cv_scan_failed SSE error) when neither yields content.
          const pdfPages = await this.ocr.renderPdfPagesToPng(buffer);
          if (pdfPages.length === 0) {
            const pdfText = await this.ocr.extractPdfText(buffer);
            if (!pdfText) {
              throw new Error('cv_scan_no_object');
            }
            yield { type: 'status', data: { step: 'extracting_text' } };
            yield { type: 'status', data: { step: 'analyzing_profile' } };
            fallbackPrompt = `${instruction}\n\nCV text:\n${pdfText}`;
            const result = await this.llm.runObjectStreamFast<ParsedCv>(actorId, {
              schema,
              prompt: fallbackPrompt,
              abortSignal,
            });
            partialObjectStream = result.partialObjectStream;
            object = result.object;
            settled = result.settled;
          } else {
            if (pdfPages.length > MAX_RENDERED_PDF_PAGES) {
              this.logger.warn(
                `CV parseStream rendered ${pdfPages.length} PDF page(s) to images (cap ${MAX_RENDERED_PDF_PAGES})`,
              );
            }
            yield { type: 'status', data: { step: 'reading_document' } };
            yield { type: 'status', data: { step: 'analyzing_profile' } };
            fallbackMessages = [
              {
                role: 'user' as const,
                content: [
                  ...pdfPages.map(
                    (page) =>
                      ({
                        type: 'image' as const,
                        image: page.toString('base64'),
                        mediaType: 'image/png' as const,
                      }) satisfies CvAttachment,
                  ),
                  { type: 'text' as const, text: instruction },
                ],
              },
            ];
            const result = await this.llm.runObjectStreamFast<ParsedCv>(actorId, {
              schema,
              messages: fallbackMessages,
              abortSignal,
            });
            partialObjectStream = result.partialObjectStream;
            object = result.object;
            settled = result.settled;
          }
        }
      } else if (contentType.startsWith('image/')) {
        const ocrFirst = await this.llm.maybeOcrFirst(buffer, contentType);
        if (ocrFirst) {
          yield { type: 'status', data: { step: 'extracting_text' } };
          yield { type: 'status', data: { step: 'analyzing_profile' } };
          fallbackPrompt = `${instruction}\n\nCV text:\n${ocrFirst.text}`;
          const result = await this.llm.runObjectStreamFast<ParsedCv>(actorId, {
            schema,
            prompt: fallbackPrompt,
            abortSignal,
          });
          partialObjectStream = result.partialObjectStream;
          object = result.object;
          settled = result.settled;
        } else {
          yield { type: 'status', data: { step: 'reading_document' } };
          yield { type: 'status', data: { step: 'analyzing_profile' } };
          fallbackMessages = [
            {
              role: 'user' as const,
              content: [
                this.buildAttachment(buffer, contentType),
                { type: 'text' as const, text: instruction },
              ],
            },
          ];
          const result = await this.llm.runObjectStreamFast<ParsedCv>(actorId, {
            schema,
            messages: fallbackMessages,
            abortSignal,
          });
          partialObjectStream = result.partialObjectStream;
          object = result.object;
          settled = result.settled;
        }
      } else {
        yield {
          type: 'error',
          data: { code: 'cv_scan_failed', message: 'Unsupported file type.' },
        };
        return;
      }

      let lastPartial: Partial<ParsedCv> = {};
      for await (const partial of partialObjectStream) {
        lastPartial = partial;
        // Only surface the allowed safe fields — never stream rawText/ocrSource/etc.
        const safePartial: CvStreamPartial = {
          fullName: partial.fullName ?? '',
          email: partial.email ?? '',
          phone: partial.phone ?? null,
          positionApplied: partial.positionApplied ?? null,
          skills: partial.skills ?? [],
          summary: partial.summary ?? null,
        };
        yield { type: 'partial', data: safePartial };
      }

      // Prefer the schema-validated final object over the last streamed partial.
      // partialObjectStream is unvalidated and stays empty on strict backends that
      // wrap their JSON (markdown fences/prose); `object` is repaired + validated.
      let finalParsed: Partial<ParsedCv> = lastPartial;
      let extractedOk = true;
      try {
        finalParsed = await object;
      } catch (objectErr) {
        // The validated object could not be produced. On the openai-compatible
        // gateway (cx/gpt-5.5 via 9router) this is the COMMON case: the model
        // reads the CV fine but returns a drifted shape (top-level `candidate`
        // wrapper, `name`/`headline`, `work_experience`, missing education) that
        // the AI SDK's schema validation rejects. Mirror the non-streaming
        // parse() recovery: re-map the raw model JSON from the error's `.text`
        // through normaliseCandidateAliases BEFORE concluding cv_scan_no_object.
        const recovered = normaliseCandidateFromError(objectErr);
        if (recovered) {
          this.logger.warn('CV streaming extraction used schema alias normalisation');
          finalParsed = recovered;
        } else {
          // No schema-valid object even after alias normalisation. The streamed
          // partials are also unvalidated and often stay empty on strict
          // backends — that's exactly when the cv_scan_no_object condition
          // fires. Treat this as a recoverable failure and run ONE non-streaming
          // fallback before giving up.
          extractedOk = false;
        }
      }

      if (!extractedOk) {
        const hasUsablePartial = Boolean(
          lastPartial.fullName || lastPartial.email || lastPartial.summary,
        );
        if (hasUsablePartial) {
          // Partials streamed something usable; trust them and skip the fallback.
          finalParsed = lastPartial;
        } else {
          // No usable partial — try one non-streaming fallback that explicitly
          // asks the model to return ONLY the raw JSON object (no markdown
          // fences, no surrounding prose). The fallback reuses the captured
          // input so it sees the exact same CV content, and the same abortSignal
          // so it cannot outlive the streaming timeout / client disconnect.
          finalParsed = await this.runFallbackExtraction(actorId, schema, {
            fallbackPrompt,
            fallbackMessages,
            abortSignal,
          });
        }
      }

      await settled;

      yield { type: 'status', data: { step: 'finalizing_candidate' } };

      const finalCandidate: CvStreamPartial & { location: string | null } = {
        fullName: finalParsed.fullName ?? '',
        email: finalParsed.email ?? '',
        phone: finalParsed.phone ?? null,
        positionApplied: finalParsed.positionApplied ?? null,
        skills: finalParsed.skills ?? [],
        summary: finalParsed.summary ?? null,
        location: finalParsed.location ?? null,
      };
      yield { type: 'status', data: { step: 'completed' } };
      yield { type: 'done', data: finalCandidate };
    } catch (err) {
      this.logger.warn({ err, actorId }, 'CV parseStream failed');
      yield {
        type: 'error',
        data: { code: 'cv_scan_failed', message: 'CV scan failed. Please try again.' },
      };
    }
  }

  private async parseText(
    actorId: string,
    schema: FlexibleSchema<ParsedCv>,
    instruction: string,
    text: string,
    source: OcrSource,
    confidence: number,
  ): Promise<CvParseResult> {
    const { object } = await this.llm.runObjectFast<ParsedCv>(actorId, {
      schema,
      prompt: `${instruction}\n\nCV text:\n${text}`,
    });

    return {
      ...object,
      rawText: text,
      ocrSource: source,
      ocrConfidence: confidence,
    };
  }

  // Non-streaming recovery call used when the streamed/repaired path produced
  // no schema-valid object. We append a "raw JSON only" directive so the
  // openai-compatible gateway stops wrapping its reply in markdown fences or
  // surrounding prose. Throws `cv_scan_no_object` if even the fallback fails
  // — the caller surfaces it as the existing safe SSE error.
  private async runFallbackExtraction(
    actorId: string,
    schema: FlexibleSchema<ParsedCv>,
    input: {
      fallbackPrompt?: string;
      fallbackMessages?: ModelMessage[];
      abortSignal?: AbortSignal;
    },
  ): Promise<ParsedCv> {
    const fallbackDirective = '\n\nReturn ONLY the raw JSON object, no markdown, no prose.';

    try {
      const { object } = await this.llm.runObjectFast<ParsedCv>(actorId, {
        schema,
        ...(input.fallbackPrompt !== undefined
          ? { prompt: `${input.fallbackPrompt}${fallbackDirective}` }
          : {}),
        ...(input.fallbackMessages !== undefined
          ? { messages: appendDirectiveToMessages(input.fallbackMessages, fallbackDirective) }
          : {}),
        abortSignal: input.abortSignal,
      });

      return object;
    } catch (err) {
      // Even the non-streaming fallback can return the gateway's drifted shape
      // (schema validation rejects it). Re-map the raw model JSON from the
      // error's `.text` through normaliseCandidateAliases before giving up, so
      // a recoverable field-name drift does not surface as cv_scan_no_object.
      const candidate = normaliseCandidateFromError(err);
      if (candidate) {
        this.logger.warn('CV streaming fallback extraction used schema alias normalisation');
        return candidate;
      }
      throw err;
    }
  }

  private async tryDirectModelExtraction(
    actorId: string,
    schema: FlexibleSchema<ParsedCv>,
    instruction: string,
    buffer: Buffer,
    contentType: string,
    label: string,
  ): Promise<CvParseResult | null> {
    return this.tryModelExtractionWithAttachments(
      actorId,
      schema,
      instruction,
      [this.buildAttachment(buffer, contentType)],
      label,
    );
  }

  private async tryRenderedPdfImageExtraction(
    actorId: string,
    schema: FlexibleSchema<ParsedCv>,
    instruction: string,
    buffer: Buffer,
  ): Promise<CvParseResult | null> {
    const pages = await this.ocr.renderPdfPagesToPng(buffer);
    if (pages.length === 0) return null;

    return this.tryModelExtractionWithAttachments(
      actorId,
      schema,
      `${instruction}\n\nThe attached images are rendered pages from the uploaded PDF. Read the visible CV text from these pages and extract the candidate profile.`,
      pages.map((page) => ({
        type: 'image' as const,
        image: page.toString('base64'),
        mediaType: 'image/png' as const,
      })),
      'rendered PDF image',
    );
  }

  private async tryModelExtractionWithAttachments(
    actorId: string,
    schema: FlexibleSchema<ParsedCv>,
    instruction: string,
    attachments: CvAttachment[],
    label: string,
  ): Promise<CvParseResult | null> {
    const messages: ModelMessage[] = [
      {
        role: 'user',
        content: [...attachments, { type: 'text', text: instruction }],
      },
    ];

    try {
      const { object } = await this.llm.runObjectFast<ParsedCv>(actorId, { schema, messages });
      return { ...object, rawText: '', ocrSource: 'vision', ocrConfidence: 1 };
    } catch (err) {
      const candidate = normaliseCandidateFromError(err);
      if (candidate) {
        this.logger.warn(`CV ${label} fast-model extraction used schema alias normalisation`);
        return { ...candidate, rawText: '', ocrSource: 'vision', ocrConfidence: 1 };
      }
      this.logger.warn(`CV ${label} fast-model extraction failed; trying default model`);
    }

    const [fastModel, defaultModel] = await Promise.all([
      this.llm.modelName(true),
      this.llm.modelName(false),
    ]);
    if (fastModel === defaultModel) return null;

    try {
      const { object } = await this.llm.runObjectDefault<ParsedCv>(actorId, { schema, messages });
      return { ...object, rawText: '', ocrSource: 'vision', ocrConfidence: 1 };
    } catch (err) {
      const candidate = normaliseCandidateFromError(err);
      if (candidate) {
        this.logger.warn(`CV ${label} default-model extraction used schema alias normalisation`);
        return { ...candidate, rawText: '', ocrSource: 'vision', ocrConfidence: 1 };
      }
      this.logger.warn(`CV ${label} default-model extraction failed; retrying with text`);
      return null;
    }
  }

  private buildAttachment(buffer: Buffer, contentType: string): CvAttachment {
    const base64 = buffer.toString('base64');
    if (contentType === 'application/pdf') {
      return { type: 'file', data: base64, mediaType: 'application/pdf' };
    }
    return { type: 'image', image: base64, mediaType: contentType as `image/${string}` };
  }

  private async extractDocxText(buffer: Buffer): Promise<string | null> {
    try {
      const result = await mammoth.extractRawText({ buffer });
      const text = result.value.trim();
      if (result.messages.length > 0) {
        this.logger.warn({ messages: result.messages }, 'DOCX text extraction reported warnings');
      }
      return text.length > 0 ? text : null;
    } catch {
      this.logger.warn('DOCX text extraction failed');
      return null;
    }
  }
}
