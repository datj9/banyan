import {
  BadRequestException,
  Controller,
  Logger,
  Post,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import type { Request as ExpressRequest, Response } from 'express';

interface AuthedRequest extends ExpressRequest {
  user: { id: string };
}
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import { Roles } from '@/hr/roles.decorator';
import { CvParserService } from '@/cv/cv-parser.service';
import { validateUpload } from '@/common/upload/validate-upload';

const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const ALLOWED = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf', DOCX_MIME]);
const MAX_SIZE = 10 * 1024 * 1024;

// Spec: server-side timeout for CV scan stream (90 s).
const CV_SCAN_TIMEOUT_MS = 90_000;
// Spec: SSE heartbeat comment interval — keeps idle proxy/Cloudflare connections alive.
const SSE_HEARTBEAT_INTERVAL_MS = 10_000;

@ApiTags('cv')
@ApiBearerAuth()
@Controller('cv')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('hr', 'system_admin')
export class CvController {
  private readonly logger = new Logger(CvController.name);

  constructor(private readonly parser: CvParserService) {}

  // NOTE: @Res() bypasses NestJS interceptors, exception filters, and response
  // serialisation. This is the standard pattern for SSE in NestJS — raw access
  // to write incremental events is required. JwtAuthGuard and RolesGuard still
  // apply normally before any data flows.
  //
  // File validation (missing file, invalid MIME) throws HTTP errors BEFORE
  // streaming starts — these are safe, specific errors that never touch SSE.
  // After headers are flushed all failures emit generic error events so no
  // stack traces, paths, prompts, raw CV text, or PII reach the browser.
  @Post('scan/stream')
  @UseInterceptors(FileInterceptor('cv', { limits: { fileSize: MAX_SIZE } }))
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: { type: 'object', properties: { cv: { type: 'string', format: 'binary' } } },
  })
  async scanStream(
    @UploadedFile() file: Express.Multer.File,
    @Req() req: AuthedRequest,
    @Res() res: Response,
  ) {
    // Validate before streaming — these produce specific HTTP 400 errors that
    // do not need to be wrapped in SSE.
    if (!file) throw new BadRequestException('cv file required');
    const mime = await validateUpload(file.buffer, ALLOWED, {
      code: 'UPLOAD_MIME_INVALID',
      field: 'cv',
    });

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    // H-1: wire client disconnect to abort the stream so no data is persisted.
    const clientAbortController = new AbortController();
    req.on('close', () => clientAbortController.abort());

    // C-1: compose client-disconnect and 90 s server timeout into one signal.
    const signal = AbortSignal.any([
      clientAbortController.signal,
      AbortSignal.timeout(CV_SCAN_TIMEOUT_MS),
    ]);

    // C-2: heartbeat comment every 10 s to keep idle proxy connections alive.
    const heartbeatTimer = setInterval(() => {
      res.write(': ping\n\n');
    }, SSE_HEARTBEAT_INTERVAL_MS);

    try {
      for await (const event of this.parser.parseStream(req.user.id, file.buffer, mime, signal)) {
        res.write(`event: ${event.type}\ndata: ${JSON.stringify(event.data)}\n\n`);
      }
    } catch (err) {
      // The generator already wraps all errors into safe error events.
      // This outer catch handles any unexpected throw that escapes the generator.
      // Log server-side only — never expose err detail to the SSE client.
      this.logger.warn({ err, actorId: req.user.id }, 'CV scanStream unexpected error');
      res.write(
        `event: error\ndata: ${JSON.stringify({ code: 'cv_scan_failed', message: 'CV scan failed.' })}\n\n`,
      );
    } finally {
      clearInterval(heartbeatTimer);
      res.end();
    }
  }
}
