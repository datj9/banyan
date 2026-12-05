import { describe, it, expect, vi, beforeEach } from 'vitest';
import { SmtpProvider } from './smtp.provider';

// vi.hoisted so mockSendMail exists when the (hoisted) vi.mock factory runs —
// required because SmtpProvider is now a static import that triggers the mock
// at module-eval time, before plain top-level vars would be initialized.
const { mockSendMail } = vi.hoisted(() => ({ mockSendMail: vi.fn() }));

vi.mock('nodemailer', () => ({
  default: {
    createTransport: vi.fn().mockReturnValue({ sendMail: mockSendMail }),
  },
  createTransport: vi.fn().mockReturnValue({ sendMail: mockSendMail }),
}));

// Generous per-test timeout: every case is fully mocked (no real I/O), but the
// dynamic-import + tiny default 5s window could starve under the full parallel
// suite's CPU load and flake. The work here is sub-200ms; the headroom only
// guards against scheduler starvation, never a real hang.
describe('SmtpProvider', () => {
  beforeEach(() => vi.clearAllMocks());

  it('sends via SMTP and returns messageId', { timeout: 20000 }, async () => {
    mockSendMail.mockResolvedValue({ messageId: '<abc@smtp>' });
    const provider = new SmtpProvider(
      { host: 'smtp.example.com', port: 587, secure: false, auth: { user: 'u', pass: 'p' } },
      'HR <hr@example.com>',
    );
    const result = await provider.send({ to: 'a@b.com', subject: 'Hi', text: 'Hello' });
    expect(result).toEqual({ ok: true, messageId: '<abc@smtp>' });
    expect(mockSendMail).toHaveBeenCalledWith(
      expect.objectContaining({ to: 'a@b.com', subject: 'Hi', text: 'Hello' }),
    );
  });

  it('returns ok:false on SMTP error', async () => {
    mockSendMail.mockRejectedValue(new Error('ECONNREFUSED'));
    const provider = new SmtpProvider(
      { host: 'smtp.example.com', port: 587, secure: false, auth: { user: 'u', pass: 'p' } },
      'HR <hr@example.com>',
    );
    const result = await provider.send({ to: 'a@b.com', subject: 'Hi', text: 'Hello' });
    expect(result).toEqual({ ok: false, error: 'ECONNREFUSED' });
  });

  it('passes attachments as nodemailer attachments', async () => {
    mockSendMail.mockResolvedValue({ messageId: 'mid' });
    const provider = new SmtpProvider(
      { host: 'smtp.example.com', port: 587, secure: false, auth: { user: 'u', pass: 'p' } },
      'HR <hr@example.com>',
    );
    const att = {
      filename: 'doc.pdf',
      content: Buffer.from('bytes'),
      contentType: 'application/pdf',
    };
    await provider.send({ to: 'a@b.com', subject: 'S', text: 'T', attachments: [att] });
    expect(mockSendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        attachments: [
          { filename: 'doc.pdf', content: att.content, contentType: 'application/pdf' },
        ],
      }),
    );
  });
});
