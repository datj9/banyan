import {
  BadRequestException,
  Controller,
  Post,
  Request,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { ReceiptParserService } from '@/receipts/receipt-parser.service';
import { validateUpload } from '@/common/upload/validate-upload';
import type { Response } from 'express';

const ALLOWED = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);
const MAX_SIZE = 10 * 1024 * 1024;

@ApiTags('receipts')
@ApiBearerAuth()
@Controller('receipts')
@UseGuards(JwtAuthGuard)
export class ReceiptsController {
  constructor(private readonly parser: ReceiptParserService) {}

  @Post('scan')
  @UseInterceptors(FileInterceptor('receipt', { limits: { fileSize: MAX_SIZE } }))
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: { type: 'object', properties: { receipt: { type: 'string', format: 'binary' } } },
  })
  async scan(@UploadedFile() file: Express.Multer.File, @Request() req: { user: { id: string } }) {
    if (!file) throw new BadRequestException('receipt file required');
    // H-3: magic-byte sniff — reject files whose content doesn't match their
    // declared MIME.  Use the sniffed MIME for downstream processing so the
    // parser always sees the real type.
    const mime = await validateUpload(file.buffer, ALLOWED, {
      code: 'UPLOAD_MIME_INVALID',
      field: 'receipt',
    });
    return this.parser.parse(req.user.id, file.buffer, mime);
  }

  @Post('scan/stream')
  @UseInterceptors(FileInterceptor('receipt', { limits: { fileSize: MAX_SIZE } }))
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: { type: 'object', properties: { receipt: { type: 'string', format: 'binary' } } },
  })
  // NOTE: @Res() bypasses NestJS interceptors, exception filters, and response
  // serialization. This is the standard pattern for SSE in NestJS — we need raw
  // access to write incremental events. Any global interceptors (logging, timing)
  // will not see this endpoint's response. The JwtAuthGuard still applies normally.
  async scanStream(
    @UploadedFile() file: Express.Multer.File,
    @Request() req: { user: { id: string } },
    @Res() res: Response,
  ) {
    if (!file) throw new BadRequestException('receipt file required');
    const mime = await validateUpload(file.buffer, ALLOWED, {
      code: 'UPLOAD_MIME_INVALID',
      field: 'receipt',
    });

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    try {
      for await (const event of this.parser.parseStream(req.user.id, file.buffer, mime)) {
        res.write(`event: ${event.type}\ndata: ${JSON.stringify(event.data)}\n\n`);
      }
    } catch (err) {
      res.write(`event: error\ndata: ${JSON.stringify({ message: 'Stream failed' })}\n\n`);
    } finally {
      res.end();
    }
  }
}
