import {
  Controller,
  Post,
  Get,
  Delete,
  Req,
  Res,
  Param,
  UseGuards,
  Inject,
  Logger,
  NotFoundException,
  BadRequestException,
  UseInterceptors,
  UploadedFile,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiTags, ApiConsumes, ApiBody } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
} from '@aws-sdk/client-s3';
import { eq, desc } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import { candidates, candidateFiles, cvSummaries } from '@/db/schema';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import { Roles } from '@/hr/roles.decorator';
import { RoutePermissionGuard } from '@/permissions/route-permission.guard';
import { RequiresRoute } from '@/permissions/requires-route.decorator';
import { LlmService, type CvSummaryResult } from '@/llm/llm.service';
import { FileDownloadTokenService } from '@/common/file-download-token';
import { validateUpload } from '@/common/upload/validate-upload';
import { appendCandidateEvent } from '@/recruitment/candidate-events';
import { SalaryAuditService, type SensitiveCategory } from '@/payroll/audit.service';
import { auditEvent } from '@/payroll/audit-context';

interface AuthedRequest extends Request {
  user: { id: string; email: string; role: string };
}

const ALLOWED_TYPES = new Set([
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'image/jpeg',
  'image/png',
]);
const MAX_SIZE = 20 * 1024 * 1024; // 20 MB

// Spec: server-side timeout for candidate-detail CV analysis (180 s).
const CV_ANALYSIS_TIMEOUT_MS = 180_000;
// Spec: SSE heartbeat comment interval — keeps idle proxy/Cloudflare connections alive.
const SSE_HEARTBEAT_INTERVAL_MS = 10_000;

/** MIME types safe to serve inline in a browser (image previews and PDFs). */
const INLINE_SAFE = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
  'application/pdf',
]);

// Stable machine step codes for the candidate-detail analysis SSE timeline.
type CvAnalysisStep =
  | 'analysis_requested'
  | 'loading_cv_file'
  | 'reading_document'
  | 'summarizing_experience'
  | 'extracting_skills'
  | 'finalizing_summary'
  | 'completed';

/** Sanitise a filename for a Content-Disposition header value. */
function safeFilename(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120);
}

/** Build a safe Content-Disposition header for a given MIME type. */
function disposition(contentType: string, filename: string): string {
  const safe = safeFilename(filename);
  return INLINE_SAFE.has(contentType)
    ? `inline; filename="${safe}"`
    : `attachment; filename="${safe}"`;
}

function s3(): S3Client {
  return new S3Client({
    endpoint: process.env.S3_ENDPOINT,
    region: process.env.S3_REGION ?? 'us-east-1',
    credentials: {
      accessKeyId: process.env.S3_ACCESS_KEY ?? '',
      secretAccessKey: process.env.S3_SECRET_KEY ?? '',
    },
    forcePathStyle: true,
  });
}

async function fetchFileFromS3(bucket: string, key: string): Promise<Buffer> {
  const obj = await s3().send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  const chunks: Buffer[] = [];
  for await (const chunk of obj.Body as AsyncIterable<Uint8Array>) {
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

function writeSseEvent(res: Response, type: string, data: unknown): void {
  res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
}

// A CV summary is worth persisting only if the model produced at least one
// substantive field. Used to distinguish a real (if sparse) extraction from a
// strict-backend failure that yielded an empty object, so we never write a
// blank `completed` row.
function hasUsableSummary(summary: Partial<CvSummaryResult>): boolean {
  return Boolean(
    summary.rawSummary ||
    (summary.keySkills?.length ?? 0) > 0 ||
    summary.experienceYears != null ||
    (summary.education?.length ?? 0) > 0 ||
    (summary.achievements?.length ?? 0) > 0 ||
    (summary.languages?.length ?? 0) > 0,
  );
}

@ApiTags('admin/candidates')
@ApiBearerAuth()
@RequiresRoute('admin.candidates')
@Controller('admin/candidates')
@UseGuards(JwtAuthGuard, RolesGuard, RoutePermissionGuard)
@Roles('hr', 'system_admin')
export class CandidateFilesController {
  private readonly logger = new Logger(CandidateFilesController.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly llmService: LlmService,
    private readonly downloadTokens: FileDownloadTokenService,
    // Required (HR-42): issuing/streaming candidate files must always be auditable.
    private readonly audit: SalaryAuditService,
  ) {}

  @Post(':candidateId/files')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_SIZE } }))
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } },
  })
  async upload(
    @Req() req: AuthedRequest,
    @Param('candidateId') candidateId: string,
    @UploadedFile() file: Express.Multer.File,
  ) {
    if (!file) throw new BadRequestException('file required');
    // H-3: magic-byte sniff — reject files whose content doesn't match their
    // declared MIME.  Store the sniffed MIME, not the client-supplied value.
    const mime = await validateUpload(file.buffer, ALLOWED_TYPES, {
      code: 'UPLOAD_MIME_INVALID',
      field: 'file',
    });

    const [candidate] = await this.db
      .select()
      .from(candidates)
      .where(eq(candidates.id, candidateId))
      .limit(1);
    if (!candidate) throw new NotFoundException('candidate not found');

    const bucket = process.env.S3_BUCKET ?? 'hr-receipts';
    const fileId = randomUUID();
    const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120);
    const key = `candidates/${candidateId}/${fileId}-${safeName}`;

    await s3().send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: file.buffer,
        ContentType: mime,
      }),
    );

    const [fileRow] = await this.db
      .insert(candidateFiles)
      .values({
        candidateId,
        uploadedByUserId: req.user.id,
        s3Bucket: bucket,
        s3Key: key,
        originalName: safeName,
        contentType: mime,
        sizeBytes: file.size,
        kind: 'cv',
      })
      .returning();

    if (!fileRow) throw new BadRequestException('failed to store file record');

    // No auto-queue: streaming analysis is driven by the client via
    // POST :candidateId/files/:fileId/analyze/stream after upload succeeds.
    return { file: fileRow };
  }

  @Get(':candidateId/files')
  async list(@Param('candidateId') candidateId: string) {
    const [candidate] = await this.db
      .select()
      .from(candidates)
      .where(eq(candidates.id, candidateId))
      .limit(1);
    if (!candidate) throw new NotFoundException('candidate not found');

    const rows = await this.db
      .select()
      .from(candidateFiles)
      .where(eq(candidateFiles.candidateId, candidateId))
      .orderBy(desc(candidateFiles.uploadedAt));

    return { files: rows };
  }

  /**
   * Mint a 60-second pre-signed URL the browser can hit directly (no
   * Authorization header) — replaces the broken `<a href="…/download">`
   * pattern. The returned URL points at the public /api/files/download
   * endpoint, which validates the token before streaming.
   */
  @Post(':candidateId/files/:fileId/download-url')
  async downloadUrl(
    @Req() req: AuthedRequest,
    @Param('candidateId') candidateId: string,
    @Param('fileId') fileId: string,
  ) {
    const [row] = await this.db
      .select()
      .from(candidateFiles)
      .where(eq(candidateFiles.id, fileId))
      .limit(1);
    if (!row || row.candidateId !== candidateId) throw new NotFoundException('file not found');

    // Fail-closed (HR-42): minting a 60s capability token to candidate comp/PII
    // is the authz moment. The same context is embedded in the token so the
    // egress endpoint can record the actual download too (see file-download).
    const category: SensitiveCategory =
      row.kind === 'offer_letter' ? 'offer_comp' : 'candidate_pii';
    await this.audit.record(
      auditEvent(req, {
        employeeId: candidateId,
        category,
        fieldName: 'candidate_file',
        action: 'read',
        reasonCode: 'candidate_file_download_url',
      }),
    );

    const { token, expiresAt } = await this.downloadTokens.sign({
      bucket: row.s3Bucket,
      key: row.s3Key,
      contentType: row.contentType,
      originalName: row.originalName,
      actorId: req.user.id,
      employeeId: candidateId,
      category,
      fieldName: 'candidate_file',
      reasonCode: 'candidate_file_download',
      viewerIsSelf: false,
    });
    return { url: `/api/files/download?token=${encodeURIComponent(token)}`, expiresAt };
  }

  @Get(':candidateId/files/:fileId/download')
  async download(
    @Req() req: AuthedRequest,
    @Param('candidateId') candidateId: string,
    @Param('fileId') fileId: string,
    @Res() res: Response,
  ) {
    const [row] = await this.db
      .select()
      .from(candidateFiles)
      .where(eq(candidateFiles.id, fileId))
      .limit(1);
    if (!row || row.candidateId !== candidateId) throw new NotFoundException('file not found');

    // Fail-closed (HR-42): audit the sensitive read BEFORE streaming raw bytes
    // (offer_letter = comp, CV = candidate PII).
    await this.audit.record(
      auditEvent(req, {
        employeeId: candidateId,
        category: row.kind === 'offer_letter' ? 'offer_comp' : 'candidate_pii',
        fieldName: 'candidate_file',
        action: 'read',
        reasonCode: 'candidate_file_download',
      }),
    );

    const obj = await s3().send(new GetObjectCommand({ Bucket: row.s3Bucket, Key: row.s3Key }));
    res.setHeader('Content-Type', row.contentType);
    // H-3: use attachment disposition for non-image/PDF to prevent browser
    // rendering of stored files (XSS / drive-by HTML execution).
    res.setHeader('Content-Disposition', disposition(row.contentType, row.originalName));
    // H-3: prevent browser MIME sniffing from overriding our Content-Type.
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (obj.ContentLength) res.setHeader('Content-Length', String(obj.ContentLength));
    if (obj.Body) {
      (obj.Body as NodeJS.ReadableStream).pipe(res);
    } else {
      res.end();
    }
  }

  /**
   * Remove a candidate's uploaded file (typically a CV uploaded by mistake).
   * Deletes the S3 object, the candidate_files row (cv_summaries cascades),
   * and writes an audit event (ISO 27001 A.12.4).
   */
  @Delete(':candidateId/files/:fileId')
  async remove(
    @Req() req: AuthedRequest,
    @Param('candidateId') candidateId: string,
    @Param('fileId') fileId: string,
  ) {
    const [row] = await this.db
      .select()
      .from(candidateFiles)
      .where(eq(candidateFiles.id, fileId))
      .limit(1);
    if (!row || row.candidateId !== candidateId) throw new NotFoundException('file not found');

    try {
      await s3().send(new DeleteObjectCommand({ Bucket: row.s3Bucket, Key: row.s3Key }));
    } catch (error: unknown) {
      // S3 delete is best-effort — if the object is already gone the DB row
      // should still be removed.  A real failure surfaces in server logs.
      this.logger.error(
        `candidate file s3 delete failed bucket=${row.s3Bucket} key=${row.s3Key}`,
        error instanceof Error ? error.stack : String(error),
      );
    }

    await this.db.transaction(async (tx) => {
      await tx.delete(candidateFiles).where(eq(candidateFiles.id, fileId));
      await appendCandidateEvent(tx, {
        candidateId,
        eventType: 'candidate_file_deleted',
        actorUserId: req.user.id,
        payload: {
          fileId,
          kind: row.kind,
          originalName: row.originalName,
        },
      });
    });

    return { deleted: true };
  }

  // NOTE: @Res() bypasses NestJS interceptors/exception filters for SSE.
  // Auth guards (JwtAuthGuard, RolesGuard, RoutePermissionGuard) still apply.
  // File ownership is checked BEFORE headers are flushed — NotFoundException
  // is a safe HTTP 404 that the client receives before any streaming starts.
  // After headers flush, all failures produce a generic safe error event.
  //
  // On success: a single COMPLETED cv_summaries row is inserted only after the
  // stream reaches done. On failure/timeout/abort: no row is inserted.
  @Post(':candidateId/files/:fileId/analyze/stream')
  async analyzeStream(
    @Req() req: AuthedRequest,
    @Param('candidateId') candidateId: string,
    @Param('fileId') fileId: string,
    @Res() res: Response,
  ) {
    const [fileRow] = await this.db
      .select()
      .from(candidateFiles)
      .where(eq(candidateFiles.id, fileId))
      .limit(1);
    if (!fileRow || fileRow.candidateId !== candidateId) {
      throw new NotFoundException('file not found');
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    // Wire client disconnect to abort the analysis so no row is persisted
    // if the browser navigates away (H-1).
    const clientAbortController = new AbortController();
    req.on('close', () => clientAbortController.abort());

    // Compose client-disconnect and server-side timeout into one signal (C-1).
    const signal = AbortSignal.any([
      clientAbortController.signal,
      AbortSignal.timeout(CV_ANALYSIS_TIMEOUT_MS),
    ]);

    await this.runCvAnalysisStream(req, candidateId, fileId, fileRow, res, signal);
  }

  // Streaming analysis: emits status/partial/done, inserts a COMPLETED cv_summaries
  // row on success. On LLM failure, timeout, or abort: emits a generic safe error
  // event and inserts no row — the previous latest summary is left unchanged.
  private async runCvAnalysisStream(
    req: AuthedRequest,
    candidateId: string,
    fileId: string,
    fileRow: { s3Bucket: string; s3Key: string; contentType: string },
    res: Response,
    signal: AbortSignal,
  ): Promise<void> {
    // Heartbeat: `: ping\n\n` comment every 10 s keeps idle proxy connections
    // alive while the LLM stream is running (C-2).
    const heartbeatTimer = setInterval(() => {
      res.write(': ping\n\n');
    }, SSE_HEARTBEAT_INTERVAL_MS);

    try {
      writeSseEvent(res, 'status', { step: 'analysis_requested' satisfies CvAnalysisStep });

      // Audit the sensitive CV access before loading file bytes (ISO 27001 A.12.4).
      await this.audit.record(
        auditEvent(req, {
          employeeId: candidateId,
          category: 'candidate_pii',
          fieldName: 'cv_summary',
          action: 'read',
          reasonCode: 'cv_analysis_stream',
        }),
      );

      writeSseEvent(res, 'status', { step: 'loading_cv_file' satisfies CvAnalysisStep });
      const fileBuffer = await fetchFileFromS3(fileRow.s3Bucket, fileRow.s3Key);

      writeSseEvent(res, 'status', { step: 'reading_document' satisfies CvAnalysisStep });

      const { partialObjectStream, object, settled } = await this.llmService.summarizeCvStream(
        req.user.id,
        fileBuffer,
        fileRow.contentType,
        signal,
      );

      writeSseEvent(res, 'status', { step: 'summarizing_experience' satisfies CvAnalysisStep });

      let lastPartial: Partial<CvSummaryResult> = {};

      for await (const partial of partialObjectStream) {
        lastPartial = partial;
        // Surface only safe summary fields — never stream raw CV text
        writeSseEvent(res, 'partial', {
          rawSummary: partial.rawSummary ?? null,
          keySkills: partial.keySkills ?? [],
          experienceYears: partial.experienceYears ?? null,
          education: partial.education ?? [],
          languages: partial.languages ?? [],
          achievements: partial.achievements ?? [],
        });
      }

      writeSseEvent(res, 'status', { step: 'extracting_skills' satisfies CvAnalysisStep });

      // Prefer the schema-validated final object over the last streamed partial.
      // partialObjectStream is unvalidated and stays empty on strict backends that
      // wrap their JSON (markdown fences/prose); `object` is repaired + validated.
      let finalSummary: Partial<CvSummaryResult> = lastPartial;
      try {
        finalSummary = await object;
      } catch {
        // The validated object could not be produced. If no usable partial was
        // streamed either, this is a genuine extraction failure — surface it as a
        // safe error rather than persisting a blank `completed` row. Rethrow into
        // the outer catch (no DB insert, generic SSE error). Mirrors parseStream.
        if (!hasUsableSummary(lastPartial)) {
          throw new Error('cv_analysis_no_object');
        }
      }

      await settled;
      writeSseEvent(res, 'status', { step: 'finalizing_summary' satisfies CvAnalysisStep });

      // H-1: if the client disconnected or the timeout fired after the LLM
      // stream finished but before the DB insert, skip the insert entirely so no
      // partial or stale row is persisted.
      if (signal.aborted) {
        this.logger.warn({ candidateId, fileId }, 'CV analysis aborted before insert — skipping');
        writeSseEvent(res, 'error', {
          code: 'cv_analysis_failed',
          message: 'CV analysis failed. Please try again.',
        });
        return;
      }

      // Persist the completed summary only after the stream succeeds.
      const modelUsed = await this.llmService.modelName();
      const [summaryRow] = await this.db
        .insert(cvSummaries)
        .values({
          candidateFileId: fileId,
          candidateId,
          modelUsed,
          status: 'completed',
          keySkills: finalSummary.keySkills ?? [],
          experienceYears:
            finalSummary.experienceYears != null ? Math.round(finalSummary.experienceYears) : null,
          education: finalSummary.education ?? [],
          languages: finalSummary.languages ?? [],
          achievements: finalSummary.achievements ?? [],
          rawSummary: finalSummary.rawSummary ?? null,
          updatedAt: new Date(),
        })
        .returning();

      writeSseEvent(res, 'status', { step: 'completed' satisfies CvAnalysisStep });
      writeSseEvent(res, 'done', { summaryId: summaryRow?.id ?? null });
    } catch {
      // Generic safe error — no stack/path/PII/prompt/raw CV text in the payload.
      // Do NOT log the raw error here: it may embed CV text, prompts, S3 keys,
      // or provider internals (ISO 27001 A.10.1.1 / A.12.4.1).
      this.logger.warn({ candidateId, fileId }, 'CV analysis stream failed');
      writeSseEvent(res, 'error', {
        code: 'cv_analysis_failed',
        message: 'CV analysis failed. Please try again.',
      });
    } finally {
      clearInterval(heartbeatTimer);
      res.end();
    }
  }
}
