/**
 * Tests for provider.types constants — guards against accidental enum drift.
 * These are pure structural tests; no mocking needed.
 */

import { describe, it, expect } from 'vitest';
import { LLM_PROVIDER_KINDS } from './provider.types';

describe('LLM_PROVIDER_KINDS', () => {
  it('contains exactly the 5 expected provider kinds', () => {
    const expected = [
      'gemini',
      'openai',
      'claude',
      'openai-compatible',
      'anthropic-compatible',
    ] as const;

    expect(LLM_PROVIDER_KINDS).toHaveLength(5);
    for (const kind of expected) {
      expect(LLM_PROVIDER_KINDS).toContain(kind);
    }
  });

  it('includes the three official provider kinds', () => {
    expect(LLM_PROVIDER_KINDS).toContain('gemini');
    expect(LLM_PROVIDER_KINDS).toContain('openai');
    expect(LLM_PROVIDER_KINDS).toContain('claude');
  });

  it('includes both compatible provider kinds', () => {
    expect(LLM_PROVIDER_KINDS).toContain('openai-compatible');
    expect(LLM_PROVIDER_KINDS).toContain('anthropic-compatible');
  });

  it('does NOT include legacy brand names openrouter or litellm', () => {
    expect(LLM_PROVIDER_KINDS).not.toContain('openrouter');
    expect(LLM_PROVIDER_KINDS).not.toContain('litellm');
  });

  it('has exactly 5 kinds — no accidental additions or removals', () => {
    expect(LLM_PROVIDER_KINDS).toHaveLength(5);
  });
});
