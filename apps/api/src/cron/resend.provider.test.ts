import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ResendProvider } from './resend.provider';

const mockSend = vi.fn();
vi.mock('resend', () => ({
  Resend: vi.fn().mockImplementation(() => ({
    emails: { send: mockSend },
  })),
}));

describe('ResendProvider', () => {
  beforeEach(() => vi.clearAllMocks());

  it('sends via Resend and returns messageId', async () => {
    mockSend.mockResolvedValue({ data: { id: 'msg-123' }, error: null });
    const provider = new ResendProvider('test-api-key', 'HR <hr@example.com>');
    const result = await provider.send({ to: 'a@b.com', subject: 'Hi', text: 'Hello' });
    expect(result).toEqual({ ok: true, messageId: 'msg-123' });
    expect(mockSend).toHaveBeenCalledWith(
      expect.objectContaining({ to: 'a@b.com', subject: 'Hi', text: 'Hello' }),
    );
  });

  it('returns ok:false on Resend error', async () => {
    mockSend.mockRejectedValue(new Error('rate limited'));
    const provider = new ResendProvider('test-api-key', 'HR <hr@example.com>');
    const result = await provider.send({ to: 'a@b.com', subject: 'Hi', text: 'Hello' });
    expect(result).toEqual({ ok: false, error: 'rate limited' });
  });

  it('passes attachments through', async () => {
    mockSend.mockResolvedValue({ data: { id: 'msg-456' }, error: null });
    const provider = new ResendProvider('test-api-key', 'HR <hr@example.com>');
    const att = { filename: 'f.pdf', content: Buffer.from('data') };
    await provider.send({ to: 'a@b.com', subject: 'S', text: 'T', attachments: [att] });
    expect(mockSend).toHaveBeenCalledWith(
      expect.objectContaining({ attachments: [{ filename: 'f.pdf', content: att.content }] }),
    );
  });
});
