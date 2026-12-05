import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import type { Request, Response } from 'express';

// Mock the AWS SDK so no real S3 call is made. The send spy lets us assert
// whether egress was attempted — central to the fail-closed test.
const s3Send = vi.fn();
vi.mock('@aws-sdk/client-s3', () => ({
  S3Client: vi.fn().mockImplementation(() => ({ send: s3Send })),
  GetObjectCommand: vi.fn().mockImplementation((input: unknown) => ({ input })),
}));

import { FileDownloadController } from '@/common/file-download.controller';
import type { FileDownloadTokenService, DownloadTokenPayload } from '@/common/file-download-token';
import type { SalaryAuditService } from '@/payroll/audit.service';

const validPayload: DownloadTokenPayload = {
  bucket: 'hr-receipts',
  key: 'claims/c1/f1-receipt.pdf',
  contentType: 'application/pdf',
  originalName: 'receipt.pdf',
  kind: 'file-download',
  actorId: 'actor-1',
  employeeId: 'emp-1',
  category: 'pii_document',
  fieldName: 'reimbursement_receipt',
  reasonCode: 'receipt_download',
  viewerIsSelf: true,
};

function makeRes(): Response & { headers: Record<string, string>; piped: boolean } {
  const headers: Record<string, string> = {};
  const res = {
    headers,
    piped: false,
    setHeader: vi.fn((k: string, v: string) => {
      headers[k] = v;
    }),
    end: vi.fn(),
  } as unknown as Response & { headers: Record<string, string>; piped: boolean };
  return res;
}

function makeReq(ip = '203.0.113.9'): Request {
  return { ip, headers: {} } as unknown as Request;
}

describe('FileDownloadController', () => {
  let tokens: { verify: ReturnType<typeof vi.fn> };
  let audit: { record: ReturnType<typeof vi.fn> };
  let controller: FileDownloadController;

  beforeEach(() => {
    s3Send.mockReset();
    s3Send.mockResolvedValue({ ContentLength: 0, Body: undefined });
    tokens = { verify: vi.fn() };
    audit = { record: vi.fn().mockResolvedValue(undefined) };
    controller = new FileDownloadController(
      tokens as unknown as FileDownloadTokenService,
      audit as unknown as SalaryAuditService,
    );
  });

  it('rejects a missing token with 400 and never touches S3 or audit', async () => {
    await expect(controller.download('', makeReq(), makeRes())).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(audit.record).not.toHaveBeenCalled();
    expect(s3Send).not.toHaveBeenCalled();
  });

  it('rejects an invalid/expired token with a single 401 (no leak) and no egress', async () => {
    tokens.verify.mockRejectedValue(new Error('jwt expired'));
    await expect(controller.download('bad', makeReq(), makeRes())).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(audit.record).not.toHaveBeenCalled();
    expect(s3Send).not.toHaveBeenCalled();
  });

  it('writes an egress audit row attributing the minter before streaming', async () => {
    tokens.verify.mockResolvedValue(validPayload);
    const res = makeRes();

    await controller.download('good', makeReq('198.51.100.7'), res);

    expect(audit.record).toHaveBeenCalledTimes(1);
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        actorId: 'actor-1',
        employeeId: 'emp-1',
        category: 'pii_document',
        fieldName: 'reimbursement_receipt',
        action: 'read',
        reasonCode: 'receipt_download_egress',
        viewerIsSelf: true,
        ip: '198.51.100.7',
      }),
    );
    // audit precedes S3 egress
    expect(audit.record.mock.invocationCallOrder[0]).toBeLessThan(
      s3Send.mock.invocationCallOrder[0],
    );
    expect(res.headers['Content-Disposition']).toBe('inline; filename="receipt.pdf"');
    expect(res.headers['X-Content-Type-Options']).toBe('nosniff');
  });

  it('FAIL-CLOSED: aborts the download when the audit write throws — no S3 egress', async () => {
    tokens.verify.mockResolvedValue(validPayload);
    audit.record.mockRejectedValue(new Error('audit DB down'));

    await expect(controller.download('good', makeReq(), makeRes())).rejects.toThrow(
      'audit DB down',
    );
    expect(s3Send).not.toHaveBeenCalled();
  });

  it('prefers x-forwarded-for for the egress IP', async () => {
    tokens.verify.mockResolvedValue(validPayload);
    const req = { ip: '10.0.0.1', headers: { 'x-forwarded-for': '198.51.100.4, 10.0.0.1' } };

    await controller.download('good', req as unknown as Request, makeRes());

    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ ip: '198.51.100.4' }));
  });
});
