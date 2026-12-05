import {
  Controller,
  Post,
  Get,
  Req,
  Res,
  UseGuards,
  Param,
  UploadedFile,
  UseInterceptors,
  Inject,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiTags, ApiConsumes, ApiBody } from '@nestjs/swagger';
import type { Response } from 'express';
import { randomUUID } from 'node:crypto';
import { S3Client, PutObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import { eq, and } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import { reimbursementClaims, receiptFiles } from '@/db/schema';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import { ensureEmployee } from '@/hr/employee-context';
import { FileDownloadTokenService } from '@/common/file-download-token';
import { validateUpload } from '@/common/upload/validate-upload';
import { AuthedRequest } from '@/common/effective-roles';
import { canViewRequestAsApproverOrFinance } from '@/common/approver-scope';
import { SalaryAuditService } from '@/payroll/audit.service';
import { auditEvent } from '@/payroll/audit-context';

const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);
const MAX_SIZE = 10 * 1024 * 1024; // 10 MB

/**
 * MIME types that are safe to serve inline in the browser.
 * Everything else gets `Content-Disposition: attachment` so the browser
 * cannot render it, preventing stored-XSS / drive-by HTML execution (H-3).
 */
const INLINE_SAFE = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
  'application/pdf',
]);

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

/** Sanitise a filename for use in a Content-Disposition header. */
function safeFilename(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120);
}

/** Derive Content-Disposition based on stored MIME type. */
function disposition(contentType: string, filename: string): string {
  const safe = safeFilename(filename);
  return INLINE_SAFE.has(contentType)
    ? `inline; filename="${safe}"`
    : `attachment; filename="${safe}"`;
}

@ApiTags('files')
@ApiBearerAuth()
@Controller('files')
@UseGuards(JwtAuthGuard, RolesGuard)
export class FilesController {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly downloadTokens: FileDownloadTokenService,
    // Required (HR-42): a self-service receipt download must always be auditable.
    private readonly audit: SalaryAuditService,
  ) {}

  @Post('receipts/:claimId')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_SIZE } }))
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } },
  })
  async upload(
    @Req() req: AuthedRequest,
    @Param('claimId') claimId: string,
    @UploadedFile() file: Express.Multer.File,
  ) {
    if (!file) throw new BadRequestException('file required');
    // H-3: magic-byte sniff — reject files whose content doesn't match their
    // declared MIME.  Store the sniffed MIME, not the client-supplied value.
    const mime = await validateUpload(file.buffer, ALLOWED_TYPES, {
      code: 'UPLOAD_MIME_INVALID',
      field: 'file',
    });

    const emp = await ensureEmployee(this.db, req.user.email);

    const [claim] = await this.db
      .select()
      .from(reimbursementClaims)
      .where(and(eq(reimbursementClaims.id, claimId), eq(reimbursementClaims.employeeId, emp.id)))
      .limit(1);
    if (!claim) throw new NotFoundException('claim not found');

    const bucket = process.env.S3_BUCKET ?? 'hr-receipts';
    const id = randomUUID();
    const safeName = safeFilename(file.originalname);
    const key = `claims/${claimId}/${id}-${safeName}`;

    await s3().send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: file.buffer,
        ContentType: mime,
      }),
    );

    const [row] = await this.db
      .insert(receiptFiles)
      .values({
        claimId,
        uploadedByUserId: req.user.id,
        s3Bucket: bucket,
        s3Key: key,
        originalName: safeName,
        contentType: mime,
        sizeBytes: file.size,
      })
      .returning();

    return { file: row };
  }

  @Get('receipts/:claimId')
  async list(@Req() req: AuthedRequest, @Param('claimId') claimId: string) {
    const emp = await ensureEmployee(this.db, req.user.email);
    const [claim] = await this.db
      .select()
      .from(reimbursementClaims)
      .where(eq(reimbursementClaims.id, claimId))
      .limit(1);
    if (!claim) throw new NotFoundException('claim not found');

    await this.requireClaimReadAccess(req, emp.id, claim.employeeId, claimId);

    const rows = await this.db.select().from(receiptFiles).where(eq(receiptFiles.claimId, claimId));
    return { files: rows };
  }

  /**
   * Mint a 60-second pre-signed URL the browser can hit directly. Same access
   * rules as `download`: owner of the claim, any approver role, or finance.
   */
  @Post('receipts/:claimId/:fileId/download-url')
  async downloadUrl(
    @Req() req: AuthedRequest,
    @Param('claimId') claimId: string,
    @Param('fileId') fileId: string,
  ) {
    const emp = await ensureEmployee(this.db, req.user.email);
    const [row] = await this.db
      .select()
      .from(receiptFiles)
      .where(eq(receiptFiles.id, fileId))
      .limit(1);
    if (!row || row.claimId !== claimId) throw new NotFoundException();

    const [claim] = await this.db
      .select()
      .from(reimbursementClaims)
      .where(eq(reimbursementClaims.id, claimId))
      .limit(1);
    if (!claim) throw new NotFoundException();
    await this.requireClaimReadAccess(req, emp.id, claim.employeeId, claimId);
    const isOwner = claim.employeeId === emp.id;

    // Fail-closed: log the financial-document access before minting the URL.
    // ownerUserId is set only when the actor owns the claim (flags viewerIsSelf);
    // approver/finance reads of someone else's receipt omit it.
    await this.audit.record(
      auditEvent(req, {
        employeeId: claim.employeeId,
        ownerUserId: isOwner ? req.user.id : undefined,
        category: 'pii_document',
        fieldName: 'reimbursement_receipt',
        action: 'read',
        reasonCode: 'receipt_download',
      }),
    );

    const { token, expiresAt } = await this.downloadTokens.sign({
      bucket: row.s3Bucket,
      key: row.s3Key,
      contentType: row.contentType,
      originalName: row.originalName,
      actorId: req.user.id,
      employeeId: claim.employeeId,
      category: 'pii_document',
      fieldName: 'reimbursement_receipt',
      reasonCode: 'receipt_download',
      viewerIsSelf: isOwner,
    });
    return { url: `/api/files/download?token=${encodeURIComponent(token)}`, expiresAt };
  }

  @Get('receipts/:claimId/:fileId/download')
  async download(
    @Req() req: AuthedRequest,
    @Param('claimId') claimId: string,
    @Param('fileId') fileId: string,
    @Res() res: Response,
  ) {
    const emp = await ensureEmployee(this.db, req.user.email);
    const [row] = await this.db
      .select()
      .from(receiptFiles)
      .where(eq(receiptFiles.id, fileId))
      .limit(1);
    if (!row || row.claimId !== claimId) throw new NotFoundException();

    const [claim] = await this.db
      .select()
      .from(reimbursementClaims)
      .where(eq(reimbursementClaims.id, claimId))
      .limit(1);
    if (!claim) throw new NotFoundException();
    await this.requireClaimReadAccess(req, emp.id, claim.employeeId, claimId);
    const isOwner = claim.employeeId === emp.id;

    // Fail-closed: log the financial-document access before streaming the file.
    // ownerUserId is set only when the actor owns the claim (flags viewerIsSelf);
    // approver/finance reads of someone else's receipt omit it.
    await this.audit.record(
      auditEvent(req, {
        employeeId: claim.employeeId,
        ownerUserId: isOwner ? req.user.id : undefined,
        category: 'pii_document',
        fieldName: 'reimbursement_receipt',
        action: 'read',
        reasonCode: 'receipt_download',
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
      // Stream the S3 object to the HTTP response.
      const body = obj.Body as NodeJS.ReadableStream;
      body.pipe(res);
    } else {
      res.end();
    }
  }

  /**
   * Scoped read-access guard for reimbursement receipt files.
   * Throws NotFoundException (not ForbiddenException) to avoid leaking claim existence.
   */
  private async requireClaimReadAccess(
    req: AuthedRequest,
    callerEmployeeId: string,
    claimEmployeeId: string,
    claimId: string,
  ): Promise<void> {
    const callerRoles = [req.user.role, ...(req.user.extraRoles ?? [])];
    const allowed = await canViewRequestAsApproverOrFinance(this.db, {
      callerEmployeeId,
      callerUserId: req.user.id,
      callerRoles,
      targetEmployeeId: claimEmployeeId,
      workflowReference: { requestType: 'reimbursement', subjectId: claimId },
    });
    if (!allowed) throw new NotFoundException();
  }
}
