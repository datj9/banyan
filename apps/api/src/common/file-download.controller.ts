import {
  Controller,
  Get,
  Query,
  Req,
  Res,
  BadRequestException,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiTags, ApiQuery } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { S3Client, GetObjectCommand } from '@aws-sdk/client-s3';
import { FileDownloadTokenService } from '@/common/file-download-token';
import { SalaryAuditService } from '@/payroll/audit.service';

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

/** MIME types that are safe to render inline in a browser. */
const INLINE_SAFE = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
  'application/pdf',
]);

/** Sanitise a filename for a Content-Disposition header value. */
function safeFilename(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120);
}

/** First client IP from x-forwarded-for, else the socket IP. */
function clientIp(req: Request): string | undefined {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length > 0) return fwd.split(',')[0]?.trim();
  return req.ip;
}

@ApiTags('files')
@Controller('files')
export class FileDownloadController {
  constructor(
    private readonly tokens: FileDownloadTokenService,
    // Required (HR-42): the actual file egress — not just the mint — must leave
    // an audit trail, so a leaked capability token can't exfiltrate a sensitive
    // file unrecorded. AuditModule is @Global so this resolves without import.
    private readonly audit: SalaryAuditService,
  ) {}

  @Get('download')
  @ApiQuery({ name: 'token', required: true })
  async download(
    @Query('token') token: string,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    if (!token) throw new BadRequestException('token required');

    let payload;
    try {
      payload = await this.tokens.verify(token);
    } catch {
      // Don't leak why (expired vs. malformed vs. wrong-kind) — single 401.
      throw new UnauthorizedException('invalid or expired download token');
    }

    // Fail-closed (HR-42): attribute the egress to the token's minter before a
    // single byte streams. The token carries the audit context captured at mint
    // time; we credit that actor and record the egress IP. If this write throws,
    // the download aborts — a sensitive file is never delivered unlogged.
    await this.audit.record({
      actorId: payload.actorId,
      employeeId: payload.employeeId,
      category: payload.category,
      fieldName: payload.fieldName,
      action: 'read',
      reasonCode: `${payload.reasonCode}_egress`,
      viewerIsSelf: payload.viewerIsSelf,
      ip: clientIp(req),
    });

    const obj = await s3().send(new GetObjectCommand({ Bucket: payload.bucket, Key: payload.key }));
    res.setHeader('Content-Type', payload.contentType);
    // H-3: serve non-image/PDF files as attachment to prevent stored-XSS /
    // drive-by HTML execution via Content-Disposition: inline.
    const safe = safeFilename(payload.originalName);
    const disp = INLINE_SAFE.has(payload.contentType)
      ? `inline; filename="${safe}"`
      : `attachment; filename="${safe}"`;
    res.setHeader('Content-Disposition', disp);
    // H-3: prevent browser MIME sniffing from overriding our Content-Type.
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (obj.ContentLength) res.setHeader('Content-Length', String(obj.ContentLength));
    if (obj.Body) {
      (obj.Body as NodeJS.ReadableStream).pipe(res);
    } else {
      res.end();
    }
  }
}
