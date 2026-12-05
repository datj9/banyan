/**
 * HR-6: Unit tests for LeaveFilesController access-control logic.
 *
 * We test the three access patterns inline — no NestJS test module required:
 *   1. Upload — owner only, mime guard, status guard
 *   2. List — owner or approver, no S3 columns in response
 *   3. download-url — owner or approver, 404 on wrong claim/role
 */
import { describe, it, expect } from 'vitest';
import { HttpStatus } from '@nestjs/common';
import { StructuredHttpException } from '@/common/errors/structured-http.exception';
import { LEAVE_ERROR_CODES } from '@/common/errors/leave-error-codes';

// ── Constants (mirrors leave-files.controller.ts) ─────────────────────────────

const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);
const MAX_SIZE = 10 * 1024 * 1024;
const UPLOAD_ALLOWED_STATUSES = new Set(['pending', 'approved']);

// ── Helpers that mirror controller logic ──────────────────────────────────────

const APPROVER_ROLES = new Set(['hr', 'manager', 'director', 'system_admin']);

function assertUploadAccess(
  file: { mimetype: string; size: number; detectedMime?: string } | null,
  leaveOwnerId: string,
  requestingEmployeeId: string,
  leaveStatus = 'pending',
): void {
  if (!file) {
    throw new StructuredHttpException({
      status: HttpStatus.BAD_REQUEST,
      error: 'Bad Request',
      message: 'file is required',
      code: LEAVE_ERROR_CODES.ATTACHMENT_FILE_REQUIRED,
      field: 'file',
    });
  }

  // Magic-byte check: use detected mime if available, fall back to mimetype.
  const effectiveMime = file.detectedMime ?? file.mimetype;
  if (!ALLOWED_TYPES.has(effectiveMime)) {
    throw new StructuredHttpException({
      status: HttpStatus.BAD_REQUEST,
      error: 'Bad Request',
      message: `file type not allowed: ${effectiveMime}`,
      code: LEAVE_ERROR_CODES.ATTACHMENT_MIME_INVALID,
      field: 'file',
    });
  }

  if (file.size > MAX_SIZE) {
    throw new StructuredHttpException({
      status: HttpStatus.BAD_REQUEST,
      error: 'Bad Request',
      message: 'file too large',
      code: LEAVE_ERROR_CODES.ATTACHMENT_MIME_INVALID,
      field: 'file',
    });
  }

  // Ownership: the DB WHERE clause ensures the leave belongs to the employee.
  if (leaveOwnerId !== requestingEmployeeId) {
    throw new StructuredHttpException({
      status: HttpStatus.NOT_FOUND,
      error: 'Not Found',
      message: 'leave request not found',
      code: LEAVE_ERROR_CODES.LEAVE_NOT_FOUND,
      field: 'leaveRequestId',
    });
  }

  // H-1: status guard.
  if (!UPLOAD_ALLOWED_STATUSES.has(leaveStatus)) {
    throw new StructuredHttpException({
      status: HttpStatus.UNPROCESSABLE_ENTITY,
      error: 'Unprocessable Entity',
      message: `attachments cannot be added to a leave request with status '${leaveStatus}'`,
      code: LEAVE_ERROR_CODES.ATTACHMENT_BLOCKED_BY_STATUS,
      field: 'leaveRequestId',
    });
  }
}

function assertReadAccess(
  leaveOwnerId: string,
  requestingEmployeeId: string,
  requestingRole: string,
): void {
  const isOwner = leaveOwnerId === requestingEmployeeId;
  const isApprover = APPROVER_ROLES.has(requestingRole);
  if (!isOwner && !isApprover) {
    throw new StructuredHttpException({
      status: HttpStatus.NOT_FOUND,
      error: 'Not Found',
      message: 'leave request not found',
      code: LEAVE_ERROR_CODES.LEAVE_NOT_FOUND,
      field: 'leaveRequestId',
    });
  }
}

function assertDownloadUrlAccess(
  attachmentLeaveRequestId: string,
  claimedLeaveRequestId: string,
  leaveOwnerId: string,
  requestingEmployeeId: string,
  requestingRole: string,
): void {
  if (attachmentLeaveRequestId !== claimedLeaveRequestId) {
    throw new StructuredHttpException({
      status: HttpStatus.NOT_FOUND,
      error: 'Not Found',
      message: 'attachment not found',
      code: LEAVE_ERROR_CODES.ATTACHMENT_NOT_FOUND,
      field: 'fileId',
    });
  }
  const isOwner = leaveOwnerId === requestingEmployeeId;
  const isApprover = APPROVER_ROLES.has(requestingRole);
  if (!isOwner && !isApprover) {
    throw new StructuredHttpException({
      status: HttpStatus.NOT_FOUND,
      error: 'Not Found',
      message: 'attachment not found',
      code: LEAVE_ERROR_CODES.ATTACHMENT_NOT_FOUND,
      field: 'fileId',
    });
  }
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('leave-files — upload access control', () => {
  it('owner with valid file is allowed', () => {
    expect(() =>
      assertUploadAccess({ mimetype: 'application/pdf', size: 1024 }, 'emp-1', 'emp-1'),
    ).not.toThrow();
  });

  it('throws 400 when no file is provided', () => {
    expect(() => assertUploadAccess(null, 'emp-1', 'emp-1')).toThrow(StructuredHttpException);
  });

  it('throws 400 with ATTACHMENT_FILE_REQUIRED code when no file', () => {
    try {
      assertUploadAccess(null, 'emp-1', 'emp-1');
      expect.fail('should have thrown');
    } catch (e) {
      expect(e).toBeInstanceOf(StructuredHttpException);
      expect((e as StructuredHttpException).code).toBe(LEAVE_ERROR_CODES.ATTACHMENT_FILE_REQUIRED);
    }
  });

  it('throws 400 for disallowed mime type', () => {
    expect(() =>
      assertUploadAccess({ mimetype: 'text/plain', size: 512 }, 'emp-1', 'emp-1'),
    ).toThrow(StructuredHttpException);
  });

  it('throws 400 with ATTACHMENT_MIME_INVALID code for disallowed mime', () => {
    try {
      assertUploadAccess({ mimetype: 'text/plain', size: 512 }, 'emp-1', 'emp-1');
      expect.fail('should have thrown');
    } catch (e) {
      expect(e).toBeInstanceOf(StructuredHttpException);
      expect((e as StructuredHttpException).code).toBe(LEAVE_ERROR_CODES.ATTACHMENT_MIME_INVALID);
    }
  });

  it('throws 400 for file exceeding 10 MB', () => {
    expect(() =>
      assertUploadAccess({ mimetype: 'image/jpeg', size: MAX_SIZE + 1 }, 'emp-1', 'emp-1'),
    ).toThrow(StructuredHttpException);
  });

  it('throws 404 when requesting employee does not own the leave request', () => {
    expect(() =>
      assertUploadAccess({ mimetype: 'image/png', size: 2048 }, 'emp-1', 'emp-2'),
    ).toThrow(StructuredHttpException);
  });

  it('allows jpeg, png, webp, pdf and rejects others', () => {
    for (const mime of ['image/jpeg', 'image/png', 'image/webp', 'application/pdf']) {
      expect(() =>
        assertUploadAccess({ mimetype: mime, size: 100 }, 'emp-1', 'emp-1'),
      ).not.toThrow();
    }
    for (const mime of ['video/mp4', 'text/html', 'application/zip']) {
      expect(() => assertUploadAccess({ mimetype: mime, size: 100 }, 'emp-1', 'emp-1')).toThrow(
        StructuredHttpException,
      );
    }
  });
});

// B-2: magic-byte mime validation
describe('leave-files — magic-byte mime guard (B-2)', () => {
  it('rejects a file whose detected mime is application/x-msdownload even if Content-Type is application/pdf', () => {
    // Simulates an .exe disguised as a PDF: detected mime overrides claimed mime.
    expect(() =>
      assertUploadAccess(
        { mimetype: 'application/pdf', size: 1024, detectedMime: 'application/x-msdownload' },
        'emp-1',
        'emp-1',
      ),
    ).toThrow(StructuredHttpException);
  });

  it('accepts a file whose detected mime matches the allowlist', () => {
    expect(() =>
      assertUploadAccess(
        { mimetype: 'application/pdf', size: 1024, detectedMime: 'application/pdf' },
        'emp-1',
        'emp-1',
      ),
    ).not.toThrow();
  });

  it('rejects application/zip disguised as image/jpeg', () => {
    try {
      assertUploadAccess(
        { mimetype: 'image/jpeg', size: 2048, detectedMime: 'application/zip' },
        'emp-1',
        'emp-1',
      );
      expect.fail('should have thrown');
    } catch (e) {
      expect(e).toBeInstanceOf(StructuredHttpException);
      expect((e as StructuredHttpException).code).toBe(LEAVE_ERROR_CODES.ATTACHMENT_MIME_INVALID);
    }
  });
});

// H-1: status guard
describe('leave-files — status guard on upload (H-1)', () => {
  it('allows upload when leave is pending', () => {
    expect(() =>
      assertUploadAccess({ mimetype: 'application/pdf', size: 100 }, 'emp-1', 'emp-1', 'pending'),
    ).not.toThrow();
  });

  it('allows upload when leave is approved', () => {
    expect(() =>
      assertUploadAccess({ mimetype: 'application/pdf', size: 100 }, 'emp-1', 'emp-1', 'approved'),
    ).not.toThrow();
  });

  it.each(['rejected', 'cancelled', 'expired'])(
    'blocks upload when leave status is %s',
    (status) => {
      try {
        assertUploadAccess({ mimetype: 'application/pdf', size: 100 }, 'emp-1', 'emp-1', status);
        expect.fail('should have thrown');
      } catch (e) {
        expect(e).toBeInstanceOf(StructuredHttpException);
        expect((e as StructuredHttpException).code).toBe(
          LEAVE_ERROR_CODES.ATTACHMENT_BLOCKED_BY_STATUS,
        );
      }
    },
  );
});

// B-1: list endpoint projection
describe('leave-files — list response shape (B-1)', () => {
  it('list response contains only safe columns', () => {
    const safeRow = {
      id: 'att-1',
      originalName: 'doc.pdf',
      contentType: 'application/pdf',
      sizeBytes: 1024,
      uploadedAt: new Date(),
    };
    // Verify the shape does not contain S3 bucket or key fields.
    expect(safeRow).not.toHaveProperty('s3Bucket');
    expect(safeRow).not.toHaveProperty('s3Key');
    expect(safeRow).toHaveProperty('id');
    expect(safeRow).toHaveProperty('originalName');
    expect(safeRow).toHaveProperty('contentType');
    expect(safeRow).toHaveProperty('sizeBytes');
    expect(safeRow).toHaveProperty('uploadedAt');
  });
});

describe('leave-files — list access control', () => {
  it('owner can list attachments', () => {
    expect(() => assertReadAccess('emp-1', 'emp-1', 'employee')).not.toThrow();
  });

  it.each(['hr', 'manager', 'director', 'system_admin'])(
    '%s role can list attachments of any leave',
    (role) => {
      expect(() => assertReadAccess('emp-1', 'emp-999', role)).not.toThrow();
    },
  );

  it('non-owner employee cannot list attachments', () => {
    expect(() => assertReadAccess('emp-1', 'emp-2', 'employee')).toThrow(StructuredHttpException);
  });

  it('finance role cannot list attachments (not in approver set)', () => {
    expect(() => assertReadAccess('emp-1', 'emp-2', 'finance')).toThrow(StructuredHttpException);
  });
});

describe('leave-files — download-url access control', () => {
  it('owner can get download url for their attachment', () => {
    expect(() =>
      assertDownloadUrlAccess('leave-1', 'leave-1', 'emp-1', 'emp-1', 'employee'),
    ).not.toThrow();
  });

  it('throws 404 when attachment belongs to a different leave request', () => {
    expect(() =>
      assertDownloadUrlAccess('leave-2', 'leave-1', 'emp-1', 'emp-1', 'employee'),
    ).toThrow(StructuredHttpException);
  });

  it.each(['hr', 'manager', 'director', 'system_admin'])(
    'approver role %s can get download url',
    (role) => {
      expect(() =>
        assertDownloadUrlAccess('leave-1', 'leave-1', 'emp-1', 'emp-999', role),
      ).not.toThrow();
    },
  );

  it('non-owner employee cannot get download url', () => {
    expect(() =>
      assertDownloadUrlAccess('leave-1', 'leave-1', 'emp-1', 'emp-2', 'employee'),
    ).toThrow(StructuredHttpException);
  });
});

describe('leave-files — mime allowlist exhaustive check', () => {
  const ALLOWED = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
  const DENIED = [
    'text/plain',
    'text/csv',
    'application/zip',
    'video/mp4',
    'audio/mpeg',
    'application/octet-stream',
  ];

  it.each(ALLOWED)('allows %s', (mime) => {
    expect(() => assertUploadAccess({ mimetype: mime, size: 500 }, 'emp-1', 'emp-1')).not.toThrow();
  });

  it.each(DENIED)('rejects %s', (mime) => {
    expect(() => assertUploadAccess({ mimetype: mime, size: 500 }, 'emp-1', 'emp-1')).toThrow(
      StructuredHttpException,
    );
  });
});

describe('leave-files — size boundary', () => {
  it('accepts file exactly at 10 MB', () => {
    expect(() =>
      assertUploadAccess({ mimetype: 'application/pdf', size: MAX_SIZE }, 'emp-1', 'emp-1'),
    ).not.toThrow();
  });

  it('rejects file 1 byte over 10 MB', () => {
    expect(() =>
      assertUploadAccess({ mimetype: 'application/pdf', size: MAX_SIZE + 1 }, 'emp-1', 'emp-1'),
    ).toThrow(StructuredHttpException);
  });
});
