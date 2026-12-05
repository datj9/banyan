import { describe, expect, it, vi } from 'vitest';
import { OutboundAuditService } from '@/llm/outbound-audit.service';

function makeDb() {
  const values = vi.fn().mockResolvedValue(undefined);
  const insert = vi.fn(() => ({ values }));
  return { db: { insert }, insert, values };
}

describe('OutboundAuditService', () => {
  it('records successful outbound calls with latency, provider, operation, tokens, and cost', async () => {
    const { db, insert, values } = makeDb();
    const service = new OutboundAuditService(db as never);

    await service.recordSuccess({
      provider: 'gemini',
      operation: 'llm.generateObject',
      actorUserId: '11111111-1111-1111-1111-111111111111',
      modelId: 'gemini-3-flash-lite-preview',
      latencyMs: 42,
      inputTokens: 10,
      outputTokens: 5,
      costCents: 1,
      metadata: { mode: 'fast' },
    });

    expect(insert).toHaveBeenCalledTimes(1);
    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'gemini',
        operation: 'llm.generateObject',
        actorUserId: '11111111-1111-1111-1111-111111111111',
        modelId: 'gemini-3-flash-lite-preview',
        status: 'success',
        latencyMs: 42,
        inputTokens: 10,
        outputTokens: 5,
        costCents: 1,
        metadata: { mode: 'fast' },
      }),
    );
  });

  it('records failed outbound calls without throwing when the audit insert fails', async () => {
    const insertFailure = new Error('db down');
    const values = vi.fn().mockRejectedValue(insertFailure);
    const insert = vi.fn(() => ({ values }));
    const service = new OutboundAuditService({ insert } as never);

    await expect(
      service.recordFailure({
        provider: 'openrouter',
        operation: 'llm.generateText',
        actorUserId: '22222222-2222-2222-2222-222222222222',
        modelId: 'anthropic/claude-sonnet-4-5',
        latencyMs: 99,
        error: new Error('rate limited'),
        metadata: { contentType: 'application/pdf' },
      }),
    ).resolves.toBeUndefined();

    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'openrouter',
        operation: 'llm.generateText',
        status: 'error',
        latencyMs: 99,
        errorMessage: 'rate limited',
      }),
    );
  });
});
