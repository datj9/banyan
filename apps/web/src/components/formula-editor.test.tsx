import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { UiPrefsProvider } from '@/providers/ui-prefs';
import { FormulaEditor } from '@/components/formula-editor';

// Mock apiFetch
vi.mock('@/lib/api', () => ({
  apiFetch: vi.fn(),
}));

import { apiFetch } from '@/lib/api';

const defaultFormula = { op: 'const', value: 100 };

function Wrapper({ children }: { children: React.ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <UiPrefsProvider>
      <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    </UiPrefsProvider>
  );
}

function renderEditor(props?: Partial<Parameters<typeof FormulaEditor>[0]>) {
  const onChange = vi.fn();
  const result = render(
    <Wrapper>
      <FormulaEditor
        value={props?.value ?? defaultFormula}
        onChange={props?.onChange ?? onChange}
        countryCode={props?.countryCode ?? 'ID'}
        context={props?.context}
      />
    </Wrapper>,
  );
  return { ...result, onChange };
}

describe('FormulaEditor', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders with default formula in the textarea', () => {
    renderEditor();
    // The formula textarea is the first textbox in the DOM
    const textarea = screen.getAllByRole('textbox')[0];
    expect(textarea).toBeDefined();
    expect(textarea.textContent ?? (textarea as HTMLTextAreaElement).value).toContain('const');
  });

  it('shows parse error when invalid JSON is typed', async () => {
    renderEditor();
    const textarea = screen.getAllByRole('textbox')[0];
    fireEvent.change(textarea, { target: { value: '{ invalid json {{' } });
    await waitFor(() => {
      const errorEl = document.querySelector('.text-danger');
      expect(errorEl).not.toBeNull();
    });
  });

  it('does not show parse error for valid JSON', async () => {
    renderEditor();
    const textarea = screen.getAllByRole('textbox')[0];
    fireEvent.change(textarea, { target: { value: JSON.stringify({ op: 'const', value: 42 }) } });
    await waitFor(() => {
      const errorEls = document.querySelectorAll('.text-danger');
      // If there's a red element, it should not contain parse-error text
      for (const el of errorEls) {
        expect(el.textContent).not.toContain('JSON');
      }
    });
  });

  it('"Run preview" button calls apiFetch with correct payload', async () => {
    const mockApiFetch = vi.mocked(apiFetch);
    mockApiFetch.mockResolvedValueOnce({ result: 12345, error: undefined });

    renderEditor({ value: { op: 'const', value: 99 }, countryCode: 'ID' });

    const runBtn = screen.getByText('Run preview');
    fireEvent.click(runBtn);

    await waitFor(() => {
      expect(mockApiFetch).toHaveBeenCalledWith(
        '/admin/payroll/components/preview',
        expect.objectContaining({ method: 'POST' }),
      );
    });

    const callArgs = mockApiFetch.mock.calls[0];
    expect(callArgs).toBeDefined();
    const bodyStr = (callArgs![1] as RequestInit).body as string;
    const body = JSON.parse(bodyStr);
    expect(body.countryCode).toBe('ID');
    expect(body.formula).toEqual({ op: 'const', value: 99 });
    expect(body.syntheticEmployee).toBeDefined();
  });

  it('shows result after successful preview', async () => {
    const mockApiFetch = vi.mocked(apiFetch);
    mockApiFetch.mockResolvedValueOnce({ result: 12345 });

    renderEditor();
    fireEvent.click(screen.getByText('Run preview'));

    await waitFor(() => {
      expect(screen.getByText(/12,345|12345/)).toBeDefined();
    });
  });

  it('shows error message when preview returns an error', async () => {
    const mockApiFetch = vi.mocked(apiFetch);
    mockApiFetch.mockResolvedValueOnce({ result: null, error: 'constant not found' });

    renderEditor();
    fireEvent.click(screen.getByText('Run preview'));

    await waitFor(() => {
      expect(screen.getByText(/constant not found/i)).toBeDefined();
    });
  });

  it('disables Run preview button when there is a parse error', async () => {
    renderEditor();
    const textarea = screen.getAllByRole('textbox')[0];
    fireEvent.change(textarea, { target: { value: 'not json' } });

    await waitFor(() => {
      const btn = screen.getByText('Run preview');
      expect((btn as HTMLButtonElement).disabled).toBe(true);
    });
  });

  it('renders tab switcher with JSON and Visual tabs', () => {
    renderEditor();
    expect(screen.getByText('JSON')).toBeDefined();
    // Button label is "Visual (coming soon)"
    expect(screen.getByRole('button', { name: /visual/i })).toBeDefined();
  });

  it('shows coming soon message when Visual tab is clicked', () => {
    renderEditor();
    fireEvent.click(screen.getByRole('button', { name: /visual/i }));
    // The visual panel renders a separate paragraph — find it specifically
    expect(screen.getByText(/Visual editor coming soon/i)).toBeDefined();
  });
});
