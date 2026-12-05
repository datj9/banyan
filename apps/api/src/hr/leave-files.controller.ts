import {
  Controller,
  Post,
  Get,
  Req,
  UseGuards,
  Param,
  UploadedFile,
  UseInterceptors,
  Inject,
  HttpStatus,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiTags, ApiConsumes, ApiBody } from '@nestjs/swagger';
import { randomUUID } from 'node:crypto';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import { eq, and } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import { leaveRequests, leaveRequestAttachments } from '@/db/schema';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import { ensureEmployee } from '@/hr/employee-context';
import { FileDownloadTokenService } from '@/common/file-download-token';
import { S3ClientService } from '@/common/s3-client.service';
import { StructuredHttpException } from '@/common/errors/structured-http.exception';
import { LEAVE_ERROR_CODES } from '@/common/errors/leave-error-codes';
import { validateUpload } from '@/common/upload/validate-upload';
import { AuthedRequest } from '@/common/effective-roles';
import { canViewRequestAsApprover } from '@/common/approver-scope';
import { SalaryAuditService } from '@/payroll/audit.service';
import { auditEvent } from '@/payroll/audit-context';

// Mirror the same allowlist and size limit as receipt files.
const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);
const MAX_SIZE = 10 * 1024 * 1024; // 10 MB

// Leave statuses that permit new attachments.
const UPLOAD_ALLOWED_STATUSES = new Set(['pending', 'approved']);

/** Shape returned by the list endpoint — excludes s3Bucket and s3Key. */
interface AttachmentView {
  id: string;
  originalName: string;
  contentType: string;
  sizeBytes: number;
  uploadedAt: Date;
}

@ApiTags('leave-files')
@ApiBearerAuth()
@Controller('leave-files')
@UseGuards(JwtAuthGuard, RolesGuard)
export class LeaveFilesController {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly downloadTokens: FileDownloadTokenService,
    private readonly s3: S3ClientService,
    // Required (HR-42): leave attachments are often medical documents (PII), so
    // minting a download capability for one must always be auditable.
    private readonly audit: SalaryAuditService,
  ) {}

  /**
   * Upload a supporting document (e.g. doctor certificate) for a leave request.
   * Only the leave owner can upload. The request must exist and belong to the
   * authenticated employee. Upload is blocked if the leave status is not
   * 'pending' or 'approved'.
   */
  @Post(':leaveRequestId')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_SIZE } }))
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } },
  })
  async upload(
    @Req() req: AuthedRequest,
    @Param('leaveRequestId') leaveRequestId: string,
    @UploadedFile() file: Express.Multer.File,
  ) {
    if (!file) {
      throw new StructuredHttpException({
        status: HttpStatus.BAD_REQUEST,
        error: 'Bad Request',
        message: 'file is required',
        code: LEAVE_ERROR_CODES.ATTACHMENT_FILE_REQUIRED,
        field: 'file',
      });
    }

    // H-3: magic-byte sniff — use shared validator instead of trusting
    // the client-supplied mimetype.
    let effectiveMime: string;
    try {
      effectiveMime = await validateUpload(file.buffer, ALLOWED_TYPES, {
        code: LEAVE_ERROR_CODES.ATTACHMENT_MIME_INVALID,
        field: 'file',
      });
    } catch {
      throw new StructuredHttpException({
        status: HttpStatus.BAD_REQUEST,
        error: 'Bad Request',
        message: `file type not allowed`,
        code: LEAVE_ERROR_CODES.ATTACHMENT_MIME_INVALID,
        field: 'file',
      });
    }

    const emp = await ensureEmployee(this.db, req.user.email);

    const [leave] = await this.db
      .select()
      .from(leaveRequests)
      .where(and(eq(leaveRequests.id, leaveRequestId), eq(leaveRequests.employeeId, emp.id)))
      .limit(1);
    if (!leave) {
      throw new StructuredHttpException({
        status: HttpStatus.NOT_FOUND,
        error: 'Not Found',
        message: 'leave request not found',
        code: LEAVE_ERROR_CODES.LEAVE_NOT_FOUND,
        field: 'leaveRequestId',
      });
    }

    // H-1: status guard — block upload when leave is not in an editable state.
    if (!UPLOAD_ALLOWED_STATUSES.has(leave.status)) {
      throw new StructuredHttpException({
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        error: 'Unprocessable Entity',
        message: `attachments cannot be added to a leave request with status '${leave.status}'`,
        code: LEAVE_ERROR_CODES.ATTACHMENT_BLOCKED_BY_STATUS,
        field: 'leaveRequestId',
      });
    }

    const bucket = process.env.S3_BUCKET ?? 'hr-receipts';
    const id = randomUUID();
    const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120);
    const key = `leave/${leaveRequestId}/${id}-${safeName}`;

    await this.s3.client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: file.buffer,
        ContentType: effectiveMime,
      }),
    );

    const [row] = await this.db
      .insert(leaveRequestAttachments)
      .values({
        leaveRequestId,
        uploadedByUserId: req.user.id,
        s3Bucket: bucket,
        s3Key: key,
        originalName: safeName,
        contentType: effectiveMime,
        sizeBytes: file.size,
      })
      .returning({
        id: leaveRequestAttachments.id,
        originalName: leaveRequestAttachments.originalName,
        contentType: leaveRequestAttachments.contentType,
        sizeBytes: leaveRequestAttachments.sizeBytes,
        uploadedAt: leaveRequestAttachments.uploadedAt,
      });

    return { file: row };
  }

  /**
   * List attachments for a leave request.
   * B-1: Returns only safe columns — s3Bucket and s3Key are excluded.
   * Access: leave owner or any approver role.
   */
  @Get(':leaveRequestId')
  async list(@Req() req: AuthedRequest, @Param('leaveRequestId') leaveRequestId: string) {
    const emp = await ensureEmployee(this.db, req.user.email);

    const [leave] = await this.db
      .select()
      .from(leaveRequests)
      .where(eq(leaveRequests.id, leaveRequestId))
      .limit(1);
    if (!leave) {
      throw new StructuredHttpException({
        status: HttpStatus.NOT_FOUND,
        error: 'Not Found',
        message: 'leave request not found',
        code: LEAVE_ERROR_CODES.LEAVE_NOT_FOUND,
        field: 'leaveRequestId',
      });
    }

    const callerRoles = [req.user.role, ...(req.user.extraRoles ?? [])];
    const leaveAllowed = await canViewRequestAsApprover(this.db, {
      callerEmployeeId: emp.id,
      callerUserId: req.user.id,
      callerRoles,
      targetEmployeeId: leave.employeeId,
      workflowReference: { requestType: 'leave', subjectId: leaveRequestId },
    });
    if (!leaveAllowed) {
      throw new StructuredHttpException({
        status: HttpStatus.NOT_FOUND,
        error: 'Not Found',
        message: 'leave request not found',
        code: LEAVE_ERROR_CODES.LEAVE_NOT_FOUND,
        field: 'leaveRequestId',
      });
    }

    // B-1: explicit column projection — never return s3Bucket / s3Key.
    const rows: AttachmentView[] = await this.db
      .select({
        id: leaveRequestAttachments.id,
        originalName: leaveRequestAttachments.originalName,
        contentType: leaveRequestAttachments.contentType,
        sizeBytes: leaveRequestAttachments.sizeBytes,
        uploadedAt: leaveRequestAttachments.uploadedAt,
      })
      .from(leaveRequestAttachments)
      .where(eq(leaveRequestAttachments.leaveRequestId, leaveRequestId));

    return { files: rows };
  }

  /**
   * Mint a short-lived download URL for a specific attachment.
   * Access: leave owner or any approver role — mirrors receipt download-url.
   */
  @Post(':leaveRequestId/:fileId/download-url')
  async downloadUrl(
    @Req() req: AuthedRequest,
    @Param('leaveRequestId') leaveRequestId: string,
    @Param('fileId') fileId: string,
  ) {
    const emp = await ensureEmployee(this.db, req.user.email);

    const [row] = await this.db
      .select()
      .from(leaveRequestAttachments)
      .where(eq(leaveRequestAttachments.id, fileId))
      .limit(1);
    if (!row || row.leaveRequestId !== leaveRequestId) {
      throw new StructuredHttpException({
        status: HttpStatus.NOT_FOUND,
        error: 'Not Found',
        message: 'attachment not found',
        code: LEAVE_ERROR_CODES.ATTACHMENT_NOT_FOUND,
        field: 'fileId',
      });
    }

    const [leave] = await this.db
      .select()
      .from(leaveRequests)
      .where(eq(leaveRequests.id, leaveRequestId))
      .limit(1);
    if (!leave) {
      throw new StructuredHttpException({
        status: HttpStatus.NOT_FOUND,
        error: 'Not Found',
        message: 'leave request not found',
        code: LEAVE_ERROR_CODES.LEAVE_NOT_FOUND,
        field: 'leaveRequestId',
      });
    }

    const callerRoles = [req.user.role, ...(req.user.extraRoles ?? [])];
    const attachmentAllowed = await canViewRequestAsApprover(this.db, {
      callerEmployeeId: emp.id,
      callerUserId: req.user.id,
      callerRoles,
      targetEmployeeId: leave.employeeId,
      workflowReference: { requestType: 'leave', subjectId: leaveRequestId },
    });
    if (!attachmentAllowed) {
      throw new StructuredHttpException({
        status: HttpStatus.NOT_FOUND,
        error: 'Not Found',
        message: 'attachment not found',
        code: LEAVE_ERROR_CODES.ATTACHMENT_NOT_FOUND,
        field: 'fileId',
      });
    }
    const isOwner = leave.employeeId === emp.id;

    // Fail-closed (HR-42): a leave attachment is often a medical document.
    // Audit the mint, and embed the same context so egress is logged too.
    await this.audit.record(
      auditEvent(req, {
        employeeId: leave.employeeId,
        ownerUserId: isOwner ? req.user.id : undefined,
        category: 'pii_document',
        fieldName: 'leave_attachment',
        action: 'read',
        reasonCode: 'leave_attachment_download_url',
      }),
    );

    const { token, expiresAt } = await this.downloadTokens.sign({
      bucket: row.s3Bucket,
      key: row.s3Key,
      contentType: row.contentType,
      originalName: row.originalName,
      actorId: req.user.id,
      employeeId: leave.employeeId,
      category: 'pii_document',
      fieldName: 'leave_attachment',
      reasonCode: 'leave_attachment_download',
      viewerIsSelf: isOwner,
    });

    return { url: `/api/files/download?token=${encodeURIComponent(token)}`, expiresAt };
  }
}
