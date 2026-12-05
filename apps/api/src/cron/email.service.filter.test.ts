/**
 * EmailService recipient filter integration tests (HR-44 WS3).
 *
 * Tests:
 *   1. Blocked `to` → suppressed, returns ok, provider never called.
 *   2. Blocked `cc` only → cc stripped, send proceeds.
 *   3. Allowed → passes through unchanged.
 *   4. Sensitive email blocked → subject stays redacted in suppressed log.
 *   5. Filter returns all-blocked (fail-closed) → suppressed, returns ok.
 *   6. Synthetic cc: allowed cc passes through; blocked cc is stripped.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Logger } from '@nestjs/common';
import { fromAny } from '@total-typescript/shoehorn';
import type { EmailRecipientFilterService } from '@/notifications/email-filter.service';

const REDACTED_LABEL = '[REDACTED sensitive email]';

function makeFilter(
  overrides: Partial<{
    filterResult: { allowed: string[]; blocked: string[] };
  }> = {},
): EmailRecipientFilterService {
  return fromAny<EmailRecipientFilterService>({
    filterRecipients: vi
      .fn()
      .mockResolvedValue(overrides.filterResult ?? { allowed: [], blocked: [] }),
  });
}

/** Collects all logged string values across every call on the spy. */
function captureLoggedStrings(spy: ReturnType<typeof vi.spyOn>): string {
  const parts: string[] = [];
  for (const callArgs of spy.mock.calls) {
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

describe('EmailService — recipient filter gating (HR-44)', () => {
  beforeEach(() => vi.resetModules());
  afterEach(() => {
    delete process.env.MAIL_PROVIDER;
    delete process.env.RESEND_API_KEY;
    delete process.env.SMTP_HOST;
  });

  it('blocked to → suppressed, returns ok, provider never called', async () => {
    const filter = makeFilter({ filterResult: { allowed: [], blocked: ['blocked@x.com'] } });
    const mockSend = vi.fn().mockResolvedValue({ ok: true, messageId: 'm1' });
    vi.doMock('./resend.provider', () => ({
      ResendProvider: vi.fn().mockImplementation(() => ({ send: mockSend })),
    }));
    process.env.MAIL_PROVIDER = 'resend';
    process.env.RESEND_API_KEY = 'key-test';

    const { EmailService } = await import('./email.service');
    const svc = new EmailService(filter);

    const result = await svc.send({ to: 'blocked@x.com', subject: 'Hello', text: 'Hi' });

    expect(result.ok).toBe(true);
    expect(mockSend).not.toHaveBeenCalled();
  });

  it('blocked to → suppressed log contains email_suppressed event', async () => {
    const filter = makeFilter({ filterResult: { allowed: [], blocked: ['blocked@x.com'] } });
    const { EmailService } = await import('./email.service');
    const svc = new EmailService(filter);

    const logSpy = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);

    await svc.send({ to: 'blocked@x.com', subject: 'Hello', text: 'Hi' });

    const logged = captureLoggedStrings(logSpy);
    expect(logged).toContain('email_suppressed');

    logSpy.mockRestore();
  });

  it('blocked cc only → cc stripped, send proceeds to provider', async () => {
    const filter = makeFilter({
      filterResult: { allowed: ['ok@x.com'], blocked: ['blocked-cc@y.com'] },
    });
    const mockSend = vi.fn().mockResolvedValue({ ok: true, messageId: 'm2' });
    vi.doMock('./resend.provider', () => ({
      ResendProvider: vi.fn().mockImplementation(() => ({ send: mockSend })),
    }));
    process.env.MAIL_PROVIDER = 'resend';
    process.env.RESEND_API_KEY = 'key-test';

    const { EmailService } = await import('./email.service');
    const svc = new EmailService(filter);

    const result = await svc.send({
      to: 'ok@x.com',
      cc: 'blocked-cc@y.com',
      subject: 'Hello',
      text: 'Hi',
    });

    expect(result.ok).toBe(true);
    expect(mockSend).toHaveBeenCalledOnce();
    // cc should be stripped from the call
    const sentEmail = mockSend.mock.calls[0][0] as { cc?: string };
    expect(sentEmail.cc).toBeUndefined();
  });

  it('allowed → passes through unchanged to provider', async () => {
    const filter = makeFilter({
      filterResult: { allowed: ['ok@x.com', 'cc@x.com'], blocked: [] },
    });
    const mockSend = vi.fn().mockResolvedValue({ ok: true, messageId: 'm3' });
    vi.doMock('./resend.provider', () => ({
      ResendProvider: vi.fn().mockImplementation(() => ({ send: mockSend })),
    }));
    process.env.MAIL_PROVIDER = 'resend';
    process.env.RESEND_API_KEY = 'key-test';

    const { EmailService } = await import('./email.service');
    const svc = new EmailService(filter);

    await svc.send({ to: 'ok@x.com', cc: 'cc@x.com', subject: 'Hello', text: 'Hi' });

    expect(mockSend).toHaveBeenCalledOnce();
    const sentEmail = mockSend.mock.calls[0][0] as { to: string; cc?: string };
    expect(sentEmail.to).toBe('ok@x.com');
    expect(sentEmail.cc).toBe('cc@x.com');
  });

  it('sensitive email blocked → subject stays redacted in suppressed log', async () => {
    const filter = makeFilter({ filterResult: { allowed: [], blocked: ['blocked@x.com'] } });
    const { EmailService } = await import('./email.service');
    const svc = new EmailService(filter);

    const logSpy = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);

    await svc.send({
      to: 'blocked@x.com',
      subject: 'Real confidential subject',
      text: 'Secret body',
      sensitive: true,
    });

    const logged = captureLoggedStrings(logSpy);
    expect(logged).toContain(REDACTED_LABEL);
    expect(logged).not.toContain('Real confidential subject');

    logSpy.mockRestore();
  });

  it('filter returns all-blocked (fail-closed) → suppressed, returns ok', async () => {
    // EmailRecipientFilterService.filterRecipients catches its own DB errors and returns
    // all-blocked. EmailService sees blocked.includes(to) and suppresses without throwing.
    const filter = makeFilter({
      filterResult: { allowed: [], blocked: ['addr@x.com'] },
    });
    const { EmailService } = await import('./email.service');
    const svc = new EmailService(filter);

    const result = await svc.send({ to: 'addr@x.com', subject: 'Hi', text: 'Body' });

    expect(result.ok).toBe(true);
  });

  it('allowed cc passes through unchanged (synthetic forward-looking cc test)', async () => {
    const filter = makeFilter({
      filterResult: { allowed: ['to@x.com', 'cc@x.com'], blocked: [] },
    });
    const mockSend = vi.fn().mockResolvedValue({ ok: true });
    vi.doMock('./resend.provider', () => ({
      ResendProvider: vi.fn().mockImplementation(() => ({ send: mockSend })),
    }));
    process.env.MAIL_PROVIDER = 'resend';
    process.env.RESEND_API_KEY = 'key-test';

    const { EmailService } = await import('./email.service');
    const svc = new EmailService(filter);

    await svc.send({ to: 'to@x.com', cc: 'cc@x.com', subject: 'Test', text: 'Body' });

    const sentEmail = mockSend.mock.calls[0][0] as { cc?: string };
    expect(sentEmail.cc).toBe('cc@x.com');
  });
});
