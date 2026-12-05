/**
 * RTL tests for AdminEmployeesImport screen.
 * Phases 4–7 each add assertions here.
 * Pattern: vi.stubGlobal('fetch', ...) + vi.mock('@/lib/api') + QueryClientProvider.
 *
 * Modelled on: apps/web/src/screens/admin-leave-report.test.tsx
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

// ─── Module mocks ──────────────────────────────────────────────────────────────

vi.mock('@/providers/ui-prefs', () => ({
  useT: () => (key: string) => key,
  useLang: () => 'en',
}));

vi.mock('@/lib/errors', () => ({
  getUserMessage: (_e: unknown, _t: unknown, fallback?: string) => fallback ?? 'error',
}));

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
}));

const mockApiFetch = vi.fn();
vi.mock('@/lib/api', () => ({
  apiFetch: (...args: unknown[]) => mockApiFetch(...args),
  getAccessToken: () => 'test-token',
}));

// ─── Import after mocks ────────────────────────────────────────────────────────

import { AdminEmployeesImport } from '@/screens/admin-employees-import';

// ─── Fixtures ─────────────────────────────────────────────────────────────────

const FIXTURE_ALLOWED_VALUES = {
  jobGrades: ['manager', 'associate', 'executive'],
  countries: ['ID', 'VN', 'SG'],
  employmentStatuses: ['permanent', 'probation', 'contract_1'],
};

const FIXTURE_PREVIEW = {
  headers: ['Email', 'Name', 'Job Grade'],
  mapping: { Email: 'email', Name: 'fullName', 'Job Grade': 'jobGrade' },
  confidence: 0.95,
  fields: ['email', 'fullName', 'jobGrade'],
  rowCount: 2,
  rawRows: [
    { Email: 'alice@example.com', Name: 'Alice', 'Job Grade': 'manager' },
    { Email: 'bob@example.com', Name: 'Bob', 'Job Grade': 'associate' },
  ],
  allowedValues: FIXTURE_ALLOWED_VALUES,
};

const FIXTURE_VALIDATE_RESPONSE = {
  results: [
    { index: 0, cellErrors: {}, warnings: {} },
    { index: 1, cellErrors: {}, warnings: {} },
  ],
  allowedValues: FIXTURE_ALLOWED_VALUES,
};

const FIXTURE_COST_CENTERS = { costCenterNames: ['Engineering', 'Finance', 'Marketing'] };
const FIXTURE_EMPLOYEES = { employees: [{ email: 'manager@example.com' }] };

// ─── Helpers ──────────────────────────────────────────────────────────────────

function createClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

function Wrapper({ children }: { children: React.ReactNode }) {
  return <QueryClientProvider client={createClient()}>{children}</QueryClientProvider>;
}

function makeFile(name = 'employees.xlsx') {
  return new File(['dummy content'], name, {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('AdminEmployeesImport — Phase 4: validate on mount', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders the upload section initially', () => {
    // Mock queries so they return something (not undefined)
    mockApiFetch.mockImplementation((path: string) => {
      if ((path as string).includes('cost-center-names'))
        return Promise.resolve(FIXTURE_COST_CENTERS);
      if ((path as string).includes('/admin/employees')) return Promise.resolve(FIXTURE_EMPLOYEES);
      return new Promise(() => {}); // Pending
    });
    render(
      <Wrapper>
        <AdminEmployeesImport />
      </Wrapper>,
    );
    // Upload button rendered (uses i18n key)
    expect(screen.getByRole('button', { name: 'importBatchAnalyzeBtn' })).toBeInTheDocument();
  });

  it('calls validate with all rows after preview loads', async () => {
    // Mock all API calls including the typeahead queries
    mockApiFetch.mockImplementation((path: string) => {
      if ((path as string).includes('cost-center-names'))
        return Promise.resolve(FIXTURE_COST_CENTERS);
      if ((path as string).includes('/admin/employees') && !(path as string).includes('import')) {
        return Promise.resolve(FIXTURE_EMPLOYEES);
      }
      if ((path as string).includes('/preview')) return Promise.resolve(FIXTURE_PREVIEW);
      if ((path as string).includes('/validate')) return Promise.resolve(FIXTURE_VALIDATE_RESPONSE);
      return Promise.resolve({});
    });

    render(
      <Wrapper>
        <AdminEmployeesImport />
      </Wrapper>,
    );

    // Simulate file input change
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    const file = makeFile();
    Object.defineProperty(fileInput, 'files', { value: [file] });
    fireEvent.change(fileInput);

    // Click analyze
    fireEvent.click(screen.getByRole('button', { name: 'importBatchAnalyzeBtn' }));

    await waitFor(() => {
      expect(mockApiFetch).toHaveBeenCalledWith(
        expect.stringContaining('/admin/employees/import/preview'),
        expect.any(Object),
      );
    });

    await waitFor(() => {
      expect(mockApiFetch).toHaveBeenCalledWith(
        expect.stringContaining('/admin/employees/import/validate'),
        expect.objectContaining({ method: 'POST' }),
      );
    });

    // Validate call should have sent both rows
    const validateCall = mockApiFetch.mock.calls.find((call: unknown[]) =>
      (call[0] as string).includes('/validate'),
    );
    expect(validateCall).toBeDefined();
    const validateBody = JSON.parse((validateCall![1] as { body: string }).body);
    expect(validateBody.rows).toHaveLength(2);
  });
});

describe('AdminEmployeesImport — Phase 6: delete dialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  function setupWithPreview() {
    mockApiFetch.mockImplementation((path: string) => {
      if ((path as string).includes('cost-center-names'))
        return Promise.resolve(FIXTURE_COST_CENTERS);
      if ((path as string).includes('/admin/employees') && !(path as string).includes('import')) {
        return Promise.resolve(FIXTURE_EMPLOYEES);
      }
      if ((path as string).includes('/preview')) return Promise.resolve(FIXTURE_PREVIEW);
      if ((path as string).includes('/validate')) return Promise.resolve(FIXTURE_VALIDATE_RESPONSE);
      return Promise.resolve({});
    });
    render(
      <Wrapper>
        <AdminEmployeesImport />
      </Wrapper>,
    );
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    Object.defineProperty(fileInput, 'files', { value: [makeFile()] });
    fireEvent.change(fileInput);
    fireEvent.click(screen.getByRole('button', { name: 'importBatchAnalyzeBtn' }));
  }

  it('opens confirm dialog when delete row button is clicked', async () => {
    setupWithPreview();
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: 'delete row' }).length).toBeGreaterThan(0);
    });
    fireEvent.click(screen.getAllByRole('button', { name: 'delete row' })[0]);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('removes the row when confirm is clicked', async () => {
    setupWithPreview();
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: 'delete row' }).length).toBe(2);
    });
    fireEvent.click(screen.getAllByRole('button', { name: 'delete row' })[0]);
    fireEvent.click(screen.getByRole('button', { name: 'importBatchDeleteConfirm' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(screen.getAllByRole('button', { name: 'delete row' }).length).toBe(1);
  });

  it('keeps the row when cancel is clicked', async () => {
    setupWithPreview();
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: 'delete row' }).length).toBe(2);
    });
    fireEvent.click(screen.getAllByRole('button', { name: 'delete row' })[0]);
    fireEvent.click(screen.getByRole('button', { name: 'importBatchDeleteCancel' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(screen.getAllByRole('button', { name: 'delete row' }).length).toBe(2);
  });

  it('closes dialog on Escape key', async () => {
    setupWithPreview();
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: 'delete row' }).length).toBeGreaterThan(0);
    });
    fireEvent.click(screen.getAllByRole('button', { name: 'delete row' })[0]);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });
});

describe('AdminEmployeesImport — Phase 6: render all rows', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders all rows (not just first 5) when preview has many rows', async () => {
    const manyRawRows = Array.from({ length: 200 }, (_, i) => ({
      Email: `user${i}@example.com`,
    }));
    const manyPreview = {
      ...FIXTURE_PREVIEW,
      headers: ['Email'],
      mapping: { Email: 'email' },
      rowCount: 200,
      rawRows: manyRawRows,
    };

    mockApiFetch.mockImplementation((path: string) => {
      if ((path as string).includes('cost-center-names'))
        return Promise.resolve(FIXTURE_COST_CENTERS);
      if ((path as string).includes('/admin/employees') && !(path as string).includes('import')) {
        return Promise.resolve(FIXTURE_EMPLOYEES);
      }
      if ((path as string).includes('/preview')) return Promise.resolve(manyPreview);
      if ((path as string).includes('/validate')) {
        return Promise.resolve({ results: [], allowedValues: FIXTURE_ALLOWED_VALUES });
      }
      return Promise.resolve({});
    });

    render(
      <Wrapper>
        <AdminEmployeesImport />
      </Wrapper>,
    );

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    const file = makeFile();
    Object.defineProperty(fileInput, 'files', { value: [file] });
    fireEvent.change(fileInput);
    fireEvent.click(screen.getByRole('button', { name: 'importBatchAnalyzeBtn' }));

    await waitFor(() => {
      // 200 data rows + 1 header = 201 rows
      const tableRows = screen.getAllByRole('row');
      expect(tableRows.length).toBeGreaterThanOrEqual(201);
    });
  });
});

describe('AdminEmployeesImport — Phase 7: error gating', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows validate unavailable banner and keeps import enabled when validate returns 5xx', async () => {
    mockApiFetch.mockImplementation((path: string) => {
      if ((path as string).includes('cost-center-names'))
        return Promise.resolve(FIXTURE_COST_CENTERS);
      if ((path as string).includes('/admin/employees') && !(path as string).includes('import')) {
        return Promise.resolve(FIXTURE_EMPLOYEES);
      }
      if ((path as string).includes('/preview')) return Promise.resolve(FIXTURE_PREVIEW);
      return Promise.reject(new Error('500 Internal Server Error'));
    });

    render(
      <Wrapper>
        <AdminEmployeesImport />
      </Wrapper>,
    );

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    const file = makeFile();
    Object.defineProperty(fileInput, 'files', { value: [file] });
    fireEvent.change(fileInput);
    fireEvent.click(screen.getByRole('button', { name: 'importBatchAnalyzeBtn' }));

    await waitFor(() => {
      // Banner uses i18n key
      expect(screen.getByText('importBatchValidateUnavailable')).toBeInTheDocument();
    });

    // Import button should be enabled (no error gating when validate unavailable)
    const importBtn = screen.getByRole('button', { name: /importBatchImportBtn/ });
    expect(importBtn).not.toBeDisabled();
  });
});

describe('AdminEmployeesImport — Phase 9: AC coverage audit', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  function setupStandardPreview() {
    mockApiFetch.mockImplementation((path: string) => {
      if ((path as string).includes('cost-center-names'))
        return Promise.resolve(FIXTURE_COST_CENTERS);
      if ((path as string).includes('/admin/employees') && !(path as string).includes('import')) {
        return Promise.resolve(FIXTURE_EMPLOYEES);
      }
      if ((path as string).includes('/preview')) return Promise.resolve(FIXTURE_PREVIEW);
      if ((path as string).includes('/validate')) return Promise.resolve(FIXTURE_VALIDATE_RESPONSE);
      return Promise.resolve({});
    });
    render(
      <Wrapper>
        <AdminEmployeesImport />
      </Wrapper>,
    );
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    Object.defineProperty(fileInput, 'files', { value: [makeFile()] });
    fireEvent.change(fileInput);
    fireEvent.click(screen.getByRole('button', { name: 'importBatchAnalyzeBtn' }));
  }

  // AC2: jobGrade column renders as <select> (combobox role) with allowed options
  it('AC2: renders jobGrade column as a select with allowed-values options', async () => {
    setupStandardPreview();
    await waitFor(() => {
      const selects = screen.getAllByRole('combobox');
      expect(selects.length).toBeGreaterThan(0);
    });
    // The select for jobGrade should include the allowed grade options
    const options = screen.getAllByRole('option', { name: 'manager' });
    expect(options.length).toBeGreaterThan(0);
  });

  // AC3: costCenterName datalist gets options from cost-center-names endpoint
  it('AC3: costCenterName column datalist contains cost center options', async () => {
    const costCenterPreview = {
      ...FIXTURE_PREVIEW,
      headers: ['Email', 'Cost Center'],
      mapping: { Email: 'email', 'Cost Center': 'costCenterName' },
      rawRows: [{ Email: 'alice@example.com', 'Cost Center': 'Engineering' }],
      rowCount: 1,
    };
    mockApiFetch.mockImplementation((path: string) => {
      if ((path as string).includes('cost-center-names'))
        return Promise.resolve(FIXTURE_COST_CENTERS);
      if ((path as string).includes('/admin/employees') && !(path as string).includes('import')) {
        return Promise.resolve(FIXTURE_EMPLOYEES);
      }
      if ((path as string).includes('/preview')) return Promise.resolve(costCenterPreview);
      if ((path as string).includes('/validate')) return Promise.resolve(FIXTURE_VALIDATE_RESPONSE);
      return Promise.resolve({});
    });
    render(
      <Wrapper>
        <AdminEmployeesImport />
      </Wrapper>,
    );
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    Object.defineProperty(fileInput, 'files', { value: [makeFile()] });
    fireEvent.change(fileInput);
    fireEvent.click(screen.getByRole('button', { name: 'importBatchAnalyzeBtn' }));

    await waitFor(() => {
      // Datalist options for cost centers should be in the DOM
      const datalistOptions = document.querySelectorAll('datalist option');
      const optionValues = Array.from(datalistOptions).map((o) => o.getAttribute('value'));
      expect(optionValues).toContain('Engineering');
      expect(optionValues).toContain('Finance');
    });
  });

  // AC5: validateOne is called with rowIndices when a cell is edited
  it('AC5: fires validate with rowIndices after cell edit', async () => {
    setupStandardPreview();
    await waitFor(() => {
      expect(mockApiFetch).toHaveBeenCalledWith(
        expect.stringContaining('/validate'),
        expect.any(Object),
      );
    });

    // Clear validate call count, then edit a cell
    mockApiFetch.mockClear();
    const emailInputs = screen.getAllByRole('textbox');
    fireEvent.change(emailInputs[0], { target: { value: 'new@example.com' } });
    fireEvent.blur(emailInputs[0]);

    await waitFor(() => {
      const validateCall = mockApiFetch.mock.calls.find((call: unknown[]) =>
        (call[0] as string).includes('/validate'),
      );
      expect(validateCall).toBeDefined();
      const body = JSON.parse((validateCall![1] as { body: string }).body);
      expect(body.rowIndices).toBeDefined();
      expect(body.rowIndices).toHaveLength(1);
    });
  });

  // AC6: import button is disabled when there are cell errors, label shows error count
  it('AC6: import button disabled and shows error count when validation has errors', async () => {
    const errorValidateResponse = {
      results: [
        { index: 0, cellErrors: { email: 'email required' }, warnings: {} },
        { index: 1, cellErrors: {}, warnings: {} },
      ],
      allowedValues: FIXTURE_ALLOWED_VALUES,
    };
    mockApiFetch.mockImplementation((path: string) => {
      if ((path as string).includes('cost-center-names'))
        return Promise.resolve(FIXTURE_COST_CENTERS);
      if ((path as string).includes('/admin/employees') && !(path as string).includes('import')) {
        return Promise.resolve(FIXTURE_EMPLOYEES);
      }
      if ((path as string).includes('/preview')) return Promise.resolve(FIXTURE_PREVIEW);
      if ((path as string).includes('/validate')) return Promise.resolve(errorValidateResponse);
      return Promise.resolve({});
    });
    render(
      <Wrapper>
        <AdminEmployeesImport />
      </Wrapper>,
    );
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    Object.defineProperty(fileInput, 'files', { value: [makeFile()] });
    fireEvent.change(fileInput);
    fireEvent.click(screen.getByRole('button', { name: 'importBatchAnalyzeBtn' }));

    // Wait for preview to load and validate to complete
    await waitFor(() => {
      expect(mockApiFetch).toHaveBeenCalledWith(
        expect.stringContaining('/validate'),
        expect.any(Object),
      );
    });

    await waitFor(
      () => {
        const importBtn = screen.getByRole('button', { name: /importBatchImportBtn/ });
        expect(importBtn).toBeDisabled();
        expect(importBtn.textContent).toContain('importBatchErrorsSuffix');
      },
      { timeout: 3000 },
    );
  });

  // AC7: when only warnings (no errors), button stays enabled and cell has warning styling
  it('AC7: import button stays enabled when validate returns only warnings', async () => {
    const warningOnlyResponse = {
      results: [
        { index: 0, cellErrors: {}, warnings: { email: 'email already exists (will be skipped)' } },
        { index: 1, cellErrors: {}, warnings: {} },
      ],
      allowedValues: FIXTURE_ALLOWED_VALUES,
    };
    mockApiFetch.mockImplementation((path: string) => {
      if ((path as string).includes('cost-center-names'))
        return Promise.resolve(FIXTURE_COST_CENTERS);
      if ((path as string).includes('/admin/employees') && !(path as string).includes('import')) {
        return Promise.resolve(FIXTURE_EMPLOYEES);
      }
      if ((path as string).includes('/preview')) return Promise.resolve(FIXTURE_PREVIEW);
      if ((path as string).includes('/validate')) return Promise.resolve(warningOnlyResponse);
      return Promise.resolve({});
    });
    render(
      <Wrapper>
        <AdminEmployeesImport />
      </Wrapper>,
    );
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    Object.defineProperty(fileInput, 'files', { value: [makeFile()] });
    fireEvent.change(fileInput);
    fireEvent.click(screen.getByRole('button', { name: 'importBatchAnalyzeBtn' }));

    await waitFor(() => {
      const importBtn = screen.getByRole('button', { name: /importBatchImportBtn/ });
      // Button should NOT be disabled — warnings do not gate the import
      expect(importBtn).not.toBeDisabled();
      // No error suffix in the label
      expect(importBtn.textContent).not.toContain('importBatchErrorsSuffix');
    });
  });
});

describe('AdminEmployeesImport — ResultPanel (post-commit)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows result panel with created count after successful commit', async () => {
    const FIXTURE_COMMIT_RESPONSE = {
      summary: { total: 2, created: 2, failed: 0 },
      results: [
        {
          index: 0,
          email: 'alice@example.com',
          ok: true,
          employeeCode: 'RKS-001',
          password: 'pass1',
        },
        {
          index: 1,
          email: 'bob@example.com',
          ok: true,
          employeeCode: 'RKS-002',
          password: 'pass2',
        },
      ],
    };

    mockApiFetch.mockImplementation((path: string) => {
      if ((path as string).includes('cost-center-names'))
        return Promise.resolve(FIXTURE_COST_CENTERS);
      if ((path as string).includes('/admin/employees') && !(path as string).includes('import')) {
        return Promise.resolve(FIXTURE_EMPLOYEES);
      }
      if ((path as string).includes('/preview')) return Promise.resolve(FIXTURE_PREVIEW);
      if ((path as string).includes('/validate')) return Promise.resolve(FIXTURE_VALIDATE_RESPONSE);
      if ((path as string).includes('/commit')) return Promise.resolve(FIXTURE_COMMIT_RESPONSE);
      return Promise.resolve({});
    });

    render(
      <Wrapper>
        <AdminEmployeesImport />
      </Wrapper>,
    );

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    Object.defineProperty(fileInput, 'files', { value: [makeFile()] });
    fireEvent.change(fileInput);
    fireEvent.click(screen.getByRole('button', { name: 'importBatchAnalyzeBtn' }));

    // Wait for preview, then click import
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /importBatchImportBtn/ })).toBeInTheDocument();
    });

    const importBtn = screen.getByRole('button', { name: /importBatchImportBtn/ });
    fireEvent.click(importBtn);

    await waitFor(() => {
      expect(mockApiFetch).toHaveBeenCalledWith(
        expect.stringContaining('/commit'),
        expect.any(Object),
      );
    });

    // ResultPanel should show the commit results. The test mocks `t` to
    // return the i18n key verbatim, so the screen renders the key with the
    // `{created}` / `{total}` placeholders left in place — assert on the
    // unsubstituted template and on the per-row email separately.
    await waitFor(() => {
      expect(screen.getByText(/importBatchResultImported/)).toBeInTheDocument();
    });
    expect(screen.getByText('alice@example.com')).toBeInTheDocument();
    expect(screen.getByText('bob@example.com')).toBeInTheDocument();
  });

  it('shows failed rows in result panel when some rows fail', async () => {
    const FIXTURE_PARTIAL_COMMIT = {
      summary: { total: 2, created: 1, failed: 1 },
      results: [
        {
          index: 0,
          email: 'alice@example.com',
          ok: true,
          employeeCode: 'RKS-001',
          password: 'pw1',
        },
        { index: 1, email: 'bob@example.com', ok: false, error: 'skipped (already exists)' },
      ],
    };

    mockApiFetch.mockImplementation((path: string) => {
      if ((path as string).includes('cost-center-names'))
        return Promise.resolve(FIXTURE_COST_CENTERS);
      if ((path as string).includes('/admin/employees') && !(path as string).includes('import')) {
        return Promise.resolve(FIXTURE_EMPLOYEES);
      }
      if ((path as string).includes('/preview')) return Promise.resolve(FIXTURE_PREVIEW);
      if ((path as string).includes('/validate')) return Promise.resolve(FIXTURE_VALIDATE_RESPONSE);
      if ((path as string).includes('/commit')) return Promise.resolve(FIXTURE_PARTIAL_COMMIT);
      return Promise.resolve({});
    });

    render(
      <Wrapper>
        <AdminEmployeesImport />
      </Wrapper>,
    );

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    Object.defineProperty(fileInput, 'files', { value: [makeFile()] });
    fireEvent.change(fileInput);
    fireEvent.click(screen.getByRole('button', { name: 'importBatchAnalyzeBtn' }));

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /importBatchImportBtn/ })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /importBatchImportBtn/ }));

    await waitFor(() => {
      expect(screen.getByText(/importBatchResultImported/)).toBeInTheDocument();
    });

    // Failed row should be visible with its error reason
    expect(screen.getByText(/skipped \(already exists\)/)).toBeInTheDocument();
  });
});

describe('AdminEmployeesImport — date field rendering', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders joinDate field as date input when joinDate column is mapped', async () => {
    const datePreview = {
      ...FIXTURE_PREVIEW,
      headers: ['Email', 'Join Date'],
      mapping: { Email: 'email', 'Join Date': 'joinDate' },
      rawRows: [{ Email: 'alice@example.com', 'Join Date': '2024-01-15' }],
      rowCount: 1,
    };

    mockApiFetch.mockImplementation((path: string) => {
      if ((path as string).includes('cost-center-names'))
        return Promise.resolve(FIXTURE_COST_CENTERS);
      if ((path as string).includes('/admin/employees') && !(path as string).includes('import')) {
        return Promise.resolve(FIXTURE_EMPLOYEES);
      }
      if ((path as string).includes('/preview')) return Promise.resolve(datePreview);
      if ((path as string).includes('/validate')) return Promise.resolve(FIXTURE_VALIDATE_RESPONSE);
      return Promise.resolve({});
    });

    render(
      <Wrapper>
        <AdminEmployeesImport />
      </Wrapper>,
    );

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    Object.defineProperty(fileInput, 'files', { value: [makeFile()] });
    fireEvent.change(fileInput);
    fireEvent.click(screen.getByRole('button', { name: 'importBatchAnalyzeBtn' }));

    await waitFor(() => {
      // Date field rendered as type="date" input
      const dateInputs = document.querySelectorAll('input[type="date"]');
      expect(dateInputs.length).toBeGreaterThan(0);
    });
  });
});
