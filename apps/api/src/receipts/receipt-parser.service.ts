import { Injectable, Logger } from '@nestjs/common';
import { type FlexibleSchema, type FilePart, type ImagePart, type ModelMessage } from 'ai';
import { z } from 'zod';
import { LlmService } from '@/llm/llm.service';
import type { OcrSource } from '@/ocr/ocr.service';

// Optional fields use `.nullable()` (not `.optional()`) for Azure-strict
// compatibility — see the matching note in cv-parser.service.ts.
export const receiptSchema = z.object({
  vendor: z.string(),
  date: z.string().describe('ISO 8601 date YYYY-MM-DD; today if unclear'),
  amount: z.number(),
  currency: z.string().describe('ISO 4217, e.g. VND/IDR/USD; default VND'),
  category: z.enum(['meals', 'transport', 'accommodation', 'medical', 'office', 'other']),
  taxAmount: z.number().nullable(),
  notes: z.string().nullable(),
});

export interface ParsedReceipt extends z.infer<typeof receiptSchema> {
  ocrConfidence: number;
  ocrSource: OcrSource;
  requiresReview: boolean;
  rawText: string;
}

// Only flag review when the model couldn't pin down the two fields a human
// must see to sanity-check a claim. Anything else (missing tax, odd category)
// is recoverable on the review screen without an alarm banner.
function extractionLooksWeak(object: z.infer<typeof receiptSchema>): boolean {
  return !object.vendor.trim() || object.amount <= 0;
}

type ReceiptObject = z.infer<typeof receiptSchema>;

const INSTRUCTION = `Extract expense receipt fields from this receipt. The receipt may be Vietnamese, Indonesian, English, or mixed. Vietnamese/Indonesian receipts use comma or period as thousands separator (e.g. "150.000" or "150,000" both mean 150000). Normalise dates to ISO 8601 (YYYY-MM-DD). The vendor name is almost always shown in the header or logo. For a normal receipt or invoice with subtotal/tax/fee/payment rows, extract the final grand total/payable amount, usually the last total line; do not add subtotal, tax, service charge, discount, payment, or balance rows together. For an activity log, order history, trip history, statement, or invoice page that lists multiple separate expense transactions, combine all visible reimbursable transaction line amounts into one amount instead of selecting only the last row. Only leave a field empty if it is genuinely absent or completely illegible.`;

@Injectable()
export class ReceiptParserService {
  private readonly logger = new Logger(ReceiptParserService.name);

  constructor(private readonly llm: LlmService) {}

  // actorId is the authenticated user who uploaded the receipt — required so
  // the LLM budget guard can attribute the token cost correctly.
  async parse(actorId: string, buffer: Buffer, contentType: string): Promise<ParsedReceipt> {
    const today = new Date().toISOString().slice(0, 10);
    const schema = receiptSchema as unknown as FlexibleSchema<ReceiptObject>;

    // Default path: send the raw image/PDF to multimodal Gemini — the model
    // sees layout (logo, totals, dates), which matters for receipt accuracy.
    // Ops can flip LLM_VISION_MODE_RECEIPTS=ocr-first to pre-extract text via
    // Google Vision and send a cheaper text-only prompt instead.
    try {
      const ocrFirst = await this.llm.maybeOcrFirst(buffer, contentType, 'receipts');
      let object: ReceiptObject;
      let ocrSource: OcrSource = 'vision';
      let ocrConfidence = 1;
      let rawText = '';
      if (ocrFirst) {
        ocrSource = ocrFirst.source;
        ocrConfidence = ocrFirst.confidence;
        rawText = ocrFirst.text;
        const result = await this.llm.runObjectFast<ReceiptObject>(actorId, {
          schema,
          prompt: `${INSTRUCTION}\n\nReceipt text (from OCR):\n${ocrFirst.text}`,
        });
        object = result.object;
      } else {
        const messages: ModelMessage[] = [
          {
            role: 'user',
            content: [buildAttachment(buffer, contentType), { type: 'text', text: INSTRUCTION }],
          },
        ];
        const result = await this.llm.runObjectFast<ReceiptObject>(actorId, {
          schema,
          messages,
        });
        object = result.object;
      }

      return {
        ...object,
        ocrConfidence,
        ocrSource,
        requiresReview: extractionLooksWeak(object),
        rawText,
      };
    } catch (err) {
      this.logger.warn({ err }, 'Receipt extraction failed; returning review stub');
      return {
        vendor: '',
        date: today,
        amount: 0,
        currency: 'VND',
        category: 'other',
        taxAmount: null,
        notes: null,
        ocrConfidence: 0,
        ocrSource: 'vision',
        requiresReview: true,
        rawText: '',
      };
    }
  }

  async *parseStream(
    actorId: string,
    buffer: Buffer,
    contentType: string,
  ): AsyncGenerator<{
    type: 'partial' | 'done' | 'error';
    data: Partial<ParsedReceipt> | ParsedReceipt | { message: string };
  }> {
    const today = new Date().toISOString().slice(0, 10);
    const schema = receiptSchema as unknown as FlexibleSchema<ReceiptObject>;

    try {
      const ocrFirst = await this.llm.maybeOcrFirst(buffer, contentType, 'receipts');
      let ocrSource: OcrSource = 'vision';
      let ocrConfidence = 1;
      let rawText = '';

      let partialObjectStream: AsyncIterable<Partial<ReceiptObject>>;
      let settled: Promise<void>;

      if (ocrFirst) {
        ocrSource = ocrFirst.source;
        ocrConfidence = ocrFirst.confidence;
        rawText = ocrFirst.text;
        const result = await this.llm.runObjectStreamFast<ReceiptObject>(actorId, {
          schema,
          prompt: `${INSTRUCTION}\n\nReceipt text (from OCR):\n${ocrFirst.text}`,
        });
        partialObjectStream = result.partialObjectStream;
        settled = result.settled;
      } else {
        const messages: ModelMessage[] = [
          {
            role: 'user',
            content: [buildAttachment(buffer, contentType), { type: 'text', text: INSTRUCTION }],
          },
        ];
        const result = await this.llm.runObjectStreamFast<ReceiptObject>(actorId, {
          schema,
          messages,
        });
        partialObjectStream = result.partialObjectStream;
        settled = result.settled;
      }

      let lastObject: Partial<ReceiptObject> = {};
      for await (const partial of partialObjectStream) {
        lastObject = partial;
        yield { type: 'partial' as const, data: partial };
      }

      await settled;

      const finalObject = lastObject as ReceiptObject;
      yield {
        type: 'done' as const,
        data: {
          ...finalObject,
          ocrConfidence,
          ocrSource,
          requiresReview: extractionLooksWeak(finalObject),
          rawText,
        },
      };
    } catch (err) {
      this.logger.warn({ err }, 'Receipt stream extraction failed');
      yield {
        type: 'error' as const,
        data: { message: 'Receipt extraction failed' },
      };
    }
  }
}

function buildAttachment(buffer: Buffer, contentType: string): FilePart | ImagePart {
  const base64 = buffer.toString('base64');
  if (contentType === 'application/pdf') {
    return { type: 'file', data: base64, mediaType: 'application/pdf' };
  }
  return { type: 'image', image: base64, mediaType: contentType as `image/${string}` };
}
