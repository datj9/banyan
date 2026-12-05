/**
 * WS4 regression tests — sensitive email log redaction (HR-43).
 *
 * Verifies that when `OutgoingEmail.sensitive === true`:
 *   1. Dry-run path: the real subject never appears in any logged argument.
 *   2. Resend error path: subject is redacted; body never logged.
 *   3. SMTP error path: subject is redacted; body never logged.
 *
 * A known 32-char password token is placed in the email body for each path.
 * The test asserts the token does NOT appear in any call to the NestJS Logger.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Logger } from '@nestjs/common';
import { fromAny } from '@total-typescript/shoehorn';
import type { EmailRecipientFilterService } from '@/notifications/email-filter.service';

/** Stub filter that allows all recipients — preserves existing test assertions. */
function makePassthroughFilter(allowedTo: string): EmailRecipientFilterService {
  return fromAny<EmailRecipientFilterService>({
    filterRecipients: vi.fn().mockResolvedValue({ allowed: [allowedTo], blocked: [] }),
  });
}

const SENSITIVE_BODY_TOKEN = 'aB3$xQ7!mZ2@kP9#wR6^yN4&hL1*vT8s';
const REAL_SUBJECT = 'Your payslip for 2026-04 is ready';
const REDACTED_LABEL = '[REDACTED sensitive email]';

/** Collects all logged string values across every call on the spy. */
function captureLoggedStrings(loggerSpy: ReturnType<typeof vi.spyOn>): string {
  const parts: string[] = [];
  for (const callArgs of loggerSpy.mock.calls) {
    for (const arg of callArgs) {
      if (typeof arg === 'string') {
        parts.push(arg);
      } else if (arg !== null && typeof arg === 'object') {
        parts.push(JSON.stringify(arg));
      }
    }
  }
  return parts.join(' ');
}

// ---------------------------------------------------------------------------
// Dry-run path
// ---------------------------------------------------------------------------
describe('sensitive email log redaction — dry-run path', () => {
  beforeEach(() => vi.resetModules());
  afterEach(() => {
    delete process.env.MAIL_PROVIDER;
    delete process.env.RESEND_API_KEY;
    delete process.env.SMTP_HOST;
  });

  it('redacts subject and never logs body token in dry-run', async () => {
    const { EmailService } = await import('./email.service');
    const service = new EmailService(makePassthroughFilter('employee@example.com'));

    const logSpy = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);

    await service.send({
      to: 'employee@example.com',
      subject: REAL_SUBJECT,
      text: `Your password: ${SENSITIVE_BODY_TOKEN}. Download the PDF from the portal.`,
      sensitive: true,
    });

    const combined = captureLoggedStrings(logSpy);

    expect(combined).not.toContain(SENSITIVE_BODY_TOKEN);
    expect(combined).not.toContain(REAL_SUBJECT);
    expect(combined).toContain(REDACTED_LABEL);

    logSpy.mockRestore();
  });

  it('keeps real subject for non-sensitive email in dry-run', async () => {
    const { EmailService } = await import('./email.service');
    const service = new EmailService(makePassthroughFilter('someone@example.com'));

    const logSpy = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);

    await service.send({
      to: 'someone@example.com',
      subject: 'Weekly digest',
      text: 'Here is your digest.',
    });

    const combined = captureLoggedStrings(logSpy);

    expect(combined).toContain('Weekly digest');
    expect(combined).not.toContain(REDACTED_LABEL);

    logSpy.mockRestore();
  });
});

// ---------------------------------------------------------------------------
// Resend error path — vi.mock must use a factory with no outer variable refs.
// ---------------------------------------------------------------------------
const mockResendSend = vi.fn();
vi.mock('resend', () => ({
  Resend: vi.fn().mockImplementation(() => ({
    emails: { send: mockResendSend },
  })),
}));

describe('sensitive email log redaction — resend error path', () => {
  beforeEach(() => vi.clearAllMocks());

  it('redacts subject and never logs body token when Resend throws', async () => {
    mockResendSend.mockRejectedValue(new Error('rate limited'));
    const { ResendProvider } = await import('./resend.provider');

    const provider = new ResendProvider('test-api-key', 'HR <hr@example.com>');
    const errorSpy = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

    const result = await provider.send({
      to: 'employee@example.com',
      subject: REAL_SUBJECT,
      text: `Password: ${SENSITIVE_BODY_TOKEN}`,
      sensitive: true,
    });

    expect(result.ok).toBe(false);

    const combined = captureLoggedStrings(errorSpy);

    expect(combined).not.toContain(SENSITIVE_BODY_TOKEN);
    expect(combined).not.toContain(REAL_SUBJECT);
    expect(combined).toContain(REDACTED_LABEL);

    errorSpy.mockRestore();
  });

  it('keeps real subject for non-sensitive email in resend error log', async () => {
    mockResendSend.mockRejectedValue(new Error('rejected'));
    const { ResendProvider } = await import('./resend.provider');

    const provider = new ResendProvider('test-api-key', 'HR <hr@example.com>');
    const errorSpy = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

    await provider.send({
      to: 'someone@example.com',
      subject: 'Regular subject',
      text: 'Regular body',
    });

    const combined = captureLoggedStrings(errorSpy);

    expect(combined).toContain('Regular subject');
    expect(combined).not.toContain(REDACTED_LABEL);

    errorSpy.mockRestore();
  });
});

// ---------------------------------------------------------------------------
// SMTP error path
// ---------------------------------------------------------------------------
const mockSendMail = vi.fn();
vi.mock('nodemailer', () => ({
  default: {
    createTransport: vi.fn().mockReturnValue({ sendMail: mockSendMail }),
  },
  createTransport: vi.fn().mockReturnValue({ sendMail: mockSendMail }),
}));

describe('sensitive email log redaction — smtp error path', () => {
  beforeEach(() => vi.clearAllMocks());

  it('redacts subject and never logs body token when SMTP throws', async () => {
    mockSendMail.mockRejectedValue(new Error('ECONNREFUSED'));
    const { SmtpProvider } = await import('./smtp.provider');

    const provider = new SmtpProvider(
      { host: 'smtp.example.com', port: 587, secure: false },
      'HR <hr@example.com>',
    );
    const errorSpy = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

    const result = await provider.send({
      to: 'employee@example.com',
      subject: REAL_SUBJECT,
      text: `Password: ${SENSITIVE_BODY_TOKEN}`,
      sensitive: true,
    });

    expect(result.ok).toBe(false);

    const combined = captureLoggedStrings(errorSpy);

    expect(combined).not.toContain(SENSITIVE_BODY_TOKEN);
    expect(combined).not.toContain(REAL_SUBJECT);
    expect(combined).toContain(REDACTED_LABEL);

    errorSpy.mockRestore();
  });

  it('keeps real subject for non-sensitive email in smtp error log', async () => {
    mockSendMail.mockRejectedValue(new Error('rejected'));
    const { SmtpProvider } = await import('./smtp.provider');

    const provider = new SmtpProvider(
      { host: 'smtp.example.com', port: 587, secure: false },
      'HR <hr@example.com>',
    );
    const errorSpy = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

    await provider.send({
      to: 'someone@example.com',
      subject: 'Regular subject',
      text: 'Regular body',
    });

    const combined = captureLoggedStrings(errorSpy);

    expect(combined).toContain('Regular subject');
    expect(combined).not.toContain(REDACTED_LABEL);

    errorSpy.mockRestore();
  });
});
