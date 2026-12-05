/**
 * Tests for the parseStreamLine function exported from feature-guide.controller.ts
 * This tests the PREFILL line parsing logic.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { parseStreamLine, FeatureGuideController } from '@/feature-guide/feature-guide.controller';
import type { Mock } from 'vitest';

// Mock the 'ai' module
vi.mock('ai', () => ({
  streamText: vi.fn(),
}));

import { streamText } from 'ai';

describe('FeatureGuideController', () => {
  let controller: FeatureGuideController;
  let mockAuditService: {
    recordSuccess: Mock;
    recordFailure: Mock;
  };
  let mockLlmService: {
    defaultModel: Mock;
    modelName: Mock;
  };
  let mockFeatureGuideService: {
    buildPrompt: Mock;
  };
  let mockActionsService: {
    execute: Mock;
  };

  beforeEach(() => {
    vi.clearAllMocks();

    mockAuditService = {
      recordSuccess: vi.fn().mockResolvedValue(undefined),
      recordFailure: vi.fn().mockResolvedValue(undefined),
    };
    mockLlmService = {
      defaultModel: vi.fn(),
      modelName: vi.fn().mockReturnValue('gpt-4o'),
    };
    mockFeatureGuideService = {
      buildPrompt: vi.fn().mockReturnValue({
        systemPrompt: 'You are a helpful assistant.',
        accessibleRouteKeys: ['leave.new', 'reimbursement.new'],
      }),
    };
    mockActionsService = {
      execute: vi.fn().mockResolvedValue({
        ok: true,
        kind: 'create_leave',
        entityId: 'leave-1',
        status: 'pending',
        message: 'Leave request submitted.',
        route: '/leave',
      }),
    };

    controller = new FeatureGuideController(
      mockFeatureGuideService,
      mockLlmService,
      mockAuditService,
      mockActionsService,
    );
  });

  describe('audit integration', () => {
    it('calls recordSuccess after stream completes with correct operation and actorUserId', async () => {
      // Create mock stream result
      const mockUsage = { inputTokens: 10, outputTokens: 5 };
      const mockResult = {
        textStream: (async function* () {
          yield 'Hello';
          yield ' world';
        })(),
        usage: Promise.resolve(mockUsage),
      };

      // Mock streamText to return our mock result
      vi.mocked(streamText).mockReturnValue(mockResult as unknown as ReturnType<typeof streamText>);

      const req = {
        user: { id: 'user-123', email: 'test@example.com', role: 'employee' },
      } as Parameters<typeof controller.chat>[0];
      const dto = { messages: [{ role: 'user', content: 'Hi' }] };
      const res = {
        setHeader: vi.fn(),
        flushHeaders: vi.fn(),
        write: vi.fn(),
        end: vi.fn(),
      } as Parameters<typeof controller.chat>[2];

      await controller.chat(req, dto, res);

      expect(mockAuditService.recordSuccess).toHaveBeenCalledWith(
        expect.objectContaining({
          provider: 'feature_guide',
          operation: 'feature_guide_chat',
          actorUserId: 'user-123',
          modelId: 'gpt-4o',
        }),
      );
      expect(mockAuditService.recordSuccess.mock.calls[0][0].latencyMs).toBeGreaterThanOrEqual(0);
      expect(mockAuditService.recordSuccess.mock.calls[0][0].inputTokens).toBe(10);
      expect(mockAuditService.recordSuccess.mock.calls[0][0].outputTokens).toBe(5);
    });

    it('streams progress frames before assistant deltas', async () => {
      const mockResult = {
        textStream: (async function* () {
          yield 'Hello';
        })(),
        usage: Promise.resolve({ inputTokens: 1, outputTokens: 1 }),
      };
      vi.mocked(streamText).mockReturnValue(mockResult as unknown as ReturnType<typeof streamText>);

      const req = {
        user: { id: 'user-123', email: 'test@example.com', role: 'employee' },
      } as Parameters<typeof controller.chat>[0];
      const dto = { messages: [{ role: 'user', content: 'Hi' }] };
      const res = {
        setHeader: vi.fn(),
        flushHeaders: vi.fn(),
        write: vi.fn(),
        end: vi.fn(),
      } as Parameters<typeof controller.chat>[2];

      await controller.chat(req, dto, res);

      const writes = (res.write as ReturnType<typeof vi.fn>).mock.calls.map((call) =>
        String(call[0]),
      );
      expect(writes[0]).toBe(`data: ${JSON.stringify({ progress: 'Analyzing request' })}\n\n`);
      expect(writes[1]).toBe(
        `data: ${JSON.stringify({ progress: 'Checking accessible HR features' })}\n\n`,
      );
      expect(writes[2]).toBe(`data: ${JSON.stringify({ progress: 'Drafting response' })}\n\n`);
      expect(writes.some((frame) => frame.includes('"delta":"Hello"'))).toBe(true);
    });

    it('calls recordFailure on stream error with error field', async () => {
      const error = new Error('LLM API error');

      // Create mock stream that throws
      const mockResult = {
        textStream: (async function* () {
          yield 'Hello';
          throw error;
        })(),
        usage: Promise.resolve({ promptTokens: 10, completionTokens: 0 }),
      };

      vi.mocked(streamText).mockReturnValue(mockResult as unknown as ReturnType<typeof streamText>);

      const req = {
        user: { id: 'user-456', email: 'test2@example.com', role: 'manager' },
      } as Parameters<typeof controller.chat>[0];
      const dto = { messages: [{ role: 'user', content: 'Hi' }] };
      const res = {
        setHeader: vi.fn(),
        flushHeaders: vi.fn(),
        write: vi.fn(),
        end: vi.fn(),
      } as Parameters<typeof controller.chat>[2];

      await controller.chat(req, dto, res);

      expect(mockAuditService.recordFailure).toHaveBeenCalledWith(
        expect.objectContaining({
          provider: 'feature_guide',
          operation: 'feature_guide_chat',
          actorUserId: 'user-456',
          modelId: 'gpt-4o',
          error: error,
        }),
      );
    });

    it('writes a generic SSE error frame without leaking internal detail', async () => {
      const error = new Error('LLM API error');
      const mockResult = {
        textStream: {
          [Symbol.asyncIterator]() {
            return {
              async next(): Promise<IteratorResult<string>> {
                throw error;
              },
            };
          },
        },
        usage: Promise.resolve({ inputTokens: 0, outputTokens: 0 }),
      };
      vi.mocked(streamText).mockReturnValue(mockResult as unknown as ReturnType<typeof streamText>);

      const req = {
        user: { id: 'user-456', email: 'test2@example.com', role: 'manager' },
      } as Parameters<typeof controller.chat>[0];
      const dto = { messages: [{ role: 'user', content: 'Hi' }] };
      const res = {
        setHeader: vi.fn(),
        flushHeaders: vi.fn(),
        write: vi.fn(),
        end: vi.fn(),
      } as Parameters<typeof controller.chat>[2];

      await controller.chat(req, dto, res);

      expect(res.write).toHaveBeenCalledWith(
        `data: ${JSON.stringify({ error: 'The assistant is unavailable right now. Please try again.' })}\n\n`,
      );
      // The raw provider error must never reach the client.
      const errorFrames = (res.write as ReturnType<typeof vi.fn>).mock.calls
        .map((call) => String(call[0]))
        .filter((frame) => frame.includes('"error"'));
      expect(errorFrames.every((frame) => !frame.includes('LLM API error'))).toBe(true);
    });
  });

  describe('executeAction', () => {
    it('delegates explicit frontend submission to action service', async () => {
      const req = {
        user: { id: 'user-123', email: 'test@example.com', role: 'employee' },
      } as Parameters<typeof controller.executeAction>[0];
      const dto = {
        kind: 'create_leave' as const,
        fields: { leaveType: 'annual', startDate: '2026-06-03', endDate: '2026-06-04' },
        clientActionId: 'leave-controller-1',
      };

      await expect(controller.executeAction(req, dto)).resolves.toMatchObject({
        ok: true,
        entityId: 'leave-1',
        route: '/leave',
      });
      expect(mockActionsService.execute).toHaveBeenCalledWith(req, dto);
    });
  });
});

describe('parseStreamLine', () => {
  it('returns delta for regular text without PREFILL prefix', () => {
    const result = parseStreamLine('Hello world\n');
    expect(result).toEqual({ type: 'delta', text: 'Hello world\n' });
  });

  it('parses valid PREFILL JSON as prefill event', () => {
    const line =
      'PREFILL:{"type":"prefill_form","route":"/leave/new","fields":{"leaveType":"annual"}}\n';
    const result = parseStreamLine(line);
    expect(result.type).toBe('prefill');
    expect((result as { type: 'prefill'; data: object }).data).toEqual({
      type: 'prefill_form',
      route: '/leave/new',
      fields: { leaveType: 'annual' },
    });
  });

  it('parses PREFILL without trailing newline', () => {
    const line =
      'PREFILL:{"type":"prefill_form","route":"/reimbursement/new","fields":{"category":"meals"}}';
    const result = parseStreamLine(line);
    expect(result.type).toBe('prefill');
    expect((result as { type: 'prefill'; data: object }).data).toEqual({
      type: 'prefill_form',
      route: '/reimbursement/new',
      fields: { category: 'meals' },
    });
  });

  it('falls back to delta for malformed PREFILL JSON', () => {
    const line = 'PREFILL:{invalid json}\n';
    const result = parseStreamLine(line);
    expect(result).toEqual({ type: 'delta', text: 'PREFILL:{invalid json}\n' });
  });

  it('handles empty line as delta', () => {
    const result = parseStreamLine('');
    expect(result).toEqual({ type: 'delta', text: '' });
  });

  it('handles line with only whitespace and PREFILL prefix', () => {
    const result = parseStreamLine('   PREFILL:{"a":1}\n');
    expect(result.type).toBe('prefill');
  });

  it('handles partial PREFILL without JSON', () => {
    const result = parseStreamLine('PREFILL:\n');
    expect(result).toEqual({ type: 'delta', text: 'PREFILL:\n' });
  });

  it('parses valid ACTION JSON as action event', () => {
    const result = parseStreamLine(
      'ACTION:{"type":"agent_action","actionId":"a1","kind":"create_leave","title":"Review","summary":"Leave","routeAfterSuccess":"/leave","fields":{"leaveType":"annual","startDate":"2026-06-03","endDate":"2026-06-04"},"missingFields":[]}\n',
    );
    expect(result.type).toBe('action');
    expect((result as { type: 'action'; data: object }).data).toMatchObject({
      kind: 'create_leave',
      routeAfterSuccess: '/leave',
    });
  });
});
