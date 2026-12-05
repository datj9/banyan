import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useDebounce } from '@/lib/use-debounce';

describe('useDebounce', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns the initial value immediately without waiting for the delay', () => {
    const { result } = renderHook(() => useDebounce('initial', 500));
    expect(result.current).toBe('initial');
  });

  it('does NOT update the debounced value before the delay elapses', () => {
    const { result, rerender } = renderHook(
      ({ value }: { value: string }) => useDebounce(value, 500),
      { initialProps: { value: 'initial' } },
    );

    rerender({ value: 'updated' });
    // 499 ms — still should not have updated
    act(() => {
      vi.advanceTimersByTime(499);
    });
    expect(result.current).toBe('initial');
  });

  it('updates the debounced value only after the full delay has elapsed', () => {
    const { result, rerender } = renderHook(
      ({ value }: { value: string }) => useDebounce(value, 500),
      { initialProps: { value: 'initial' } },
    );

    rerender({ value: 'updated' });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(result.current).toBe('updated');
  });

  it('resets the timer on rapid changes — only the last value is emitted after the delay', () => {
    const { result, rerender } = renderHook(
      ({ value }: { value: string }) => useDebounce(value, 500),
      { initialProps: { value: 'initial' } },
    );

    rerender({ value: 'first' });
    act(() => {
      vi.advanceTimersByTime(200);
    });
    // still initial because 500ms has not elapsed
    expect(result.current).toBe('initial');

    rerender({ value: 'second' });
    act(() => {
      vi.advanceTimersByTime(200);
    });
    // 400ms total from 'first', but only 200ms from 'second' — still initial
    expect(result.current).toBe('initial');

    rerender({ value: 'third' });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    // 500ms from 'third' has now elapsed — debounced value is 'third', not 'second'
    expect(result.current).toBe('third');
  });

  it('cleans up the timer on unmount to prevent state updates on unmounted component', () => {
    const { result, rerender, unmount } = renderHook(
      ({ value }: { value: string }) => useDebounce(value, 500),
      { initialProps: { value: 'initial' } },
    );

    rerender({ value: 'updated' });
    unmount();

    // Advancing timers after unmount should not throw or update state
    expect(() => {
      act(() => {
        vi.advanceTimersByTime(1000);
      });
    }).not.toThrow();

    // The hook state at unmount time was still 'initial'
    expect(result.current).toBe('initial');
  });

  it('respects a custom delayMs parameter', () => {
    const { result, rerender } = renderHook(
      ({ value }: { value: string }) => useDebounce(value, 1000),
      { initialProps: { value: 'start' } },
    );

    rerender({ value: 'end' });

    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(result.current).toBe('start'); // 500ms < 1000ms delay

    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(result.current).toBe('end'); // exactly 1000ms elapsed
  });
});
