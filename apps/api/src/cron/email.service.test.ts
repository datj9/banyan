import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fromAny } from '@total-typescript/shoehorn';
import type { EmailRecipientFilterService } from '@/notifications/email-filter.service';

/** Stub filter that allows all recipients — preserves existing test assertions. */
function makePassthroughFilter(allowedTo: string): EmailRecipientFilterService {
  return fromAny<EmailRecipientFilterService>({
    filterRecipients: vi.fn().mockResolvedValue({ allowed: [allowedTo], blocked: [] }),
  });
}

describe('EmailService factory', () => {
  beforeEach(() => vi.resetModules());
  afterEach(() => {
    delete process.env.MAIL_PROVIDER;
    delete process.env.RESEND_API_KEY;
    delete process.env.MAIL_FROM;
    delete process.env.SMTP_HOST;
    delete process.env.SMTP_PORT;
    delete process.env.SMTP_USER;
    delete process.env.SMTP_PASS;
    delete process.env.SMTP_SECURE;
  });

  it('dry-run when no provider configured', async () => {
    const { EmailService } = await import('./email.service');
    const svc = new EmailService(makePassthroughFilter('a@b.com'));
    const result = await svc.send({ to: 'a@b.com', subject: 'S', text: 'T' });
    expect(result.ok).toBe(true);
  });

  it('uses ResendProvider when MAIL_PROVIDER=resend + RESEND_API_KEY set', async () => {
    process.env.MAIL_PROVIDER = 'resend';
    process.env.RESEND_API_KEY = 'key-abc';
    const mockSend = vi.fn().mockResolvedValue({ ok: true, messageId: 'm1' });
    vi.doMock('./resend.provider', () => ({
      ResendProvider: vi.fn().mockImplementation(() => ({ send: mockSend })),
    }));
    const { EmailService } = await import('./email.service');
    const svc = new EmailService(makePassthroughFilter('a@b.com'));
    const result = await svc.send({ to: 'a@b.com', subject: 'S', text: 'T' });
    expect(mockSend).toHaveBeenCalledOnce();
    expect(result.ok).toBe(true);
  });

  it('uses SmtpProvider when MAIL_PROVIDER=smtp + SMTP_HOST set', async () => {
    process.env.MAIL_PROVIDER = 'smtp';
    process.env.SMTP_HOST = 'smtp.example.com';
    process.env.SMTP_PORT = '587';
    const mockSend = vi.fn().mockResolvedValue({ ok: true, messageId: 'm2' });
    vi.doMock('./smtp.provider', () => ({
      SmtpProvider: vi.fn().mockImplementation(() => ({ send: mockSend })),
    }));
    const { EmailService } = await import('./email.service');
    const svc = new EmailService(makePassthroughFilter('a@b.com'));
    const result = await svc.send({ to: 'a@b.com', subject: 'S', text: 'T' });
    expect(mockSend).toHaveBeenCalledOnce();
    expect(result.ok).toBe(true);
  });
});
