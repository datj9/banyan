import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  downloadImportTemplate,
  filterEmployees,
  formatEmployeeUserRoles,
  selectableAdditionalRoles,
  type Employee,
  type FilterState,
} from '@/screens/admin/employees/admin-employees';

// Mock fetch globally for download tests
const mockFetch = vi.fn();
global.fetch = mockFetch;

// Mock getAccessToken - need to mock the entire module since it's imported directly
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual('@/lib/api');
  return {
    ...actual,
    getAccessToken: vi.fn().mockReturnValue('mock-token'),
  };
});

// Mock URL.createObjectURL and URL.revokeObjectURL for jsdom
const mockCreateObjectURL = vi.fn(() => 'blob:http://localhost/mock-url');
const mockRevokeObjectURL = vi.fn();
vi.stubGlobal('URL', {
  createObjectURL: mockCreateObjectURL,
  revokeObjectURL: mockRevokeObjectURL,
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe('downloadImportTemplate', () => {
  beforeEach(() => {
    // Clear any existing DOM elements from previous tests
    document.body.innerHTML = '';
    vi.clearAllMocks();
  });

  it('fetches the XLSX template from the API endpoint with authentication', async () => {
    // Mock fetch to return a blob
    const mockBlob = new Blob(['fake xlsx content'], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const mockResponse = {
      ok: true,
      blob: vi.fn().mockResolvedValue(mockBlob),
    };
    mockFetch.mockResolvedValue(mockResponse as unknown as Response);

    // Call the download function
    await downloadImportTemplate();

    // Verify fetch was called with correct path and auth header
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [url, options] = mockFetch.mock.calls[0];
    expect(url).toContain('/admin/employees/import/template');
    expect(options?.headers).toBeDefined();
    // The auth header should be present (either via Authorization or via apiFetch pattern)
    const headers = options?.headers as Headers;
    expect(headers.get('Authorization')).toBeTruthy();
  });

  it('downloads the file with .xlsx extension', async () => {
    const mockBlob = new Blob(['fake xlsx content'], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const mockResponse = {
      ok: true,
      blob: vi.fn().mockResolvedValue(mockBlob),
    };
    mockFetch.mockResolvedValue(mockResponse as unknown as Response);

    // Spy on document.createElement to capture the anchor
    const createElementSpy = vi.spyOn(document, 'createElement');

    await downloadImportTemplate();

    // Find the anchor element that was created
    const anchor = createElementSpy.mock.results.find((r) => r.value.tagName === 'A')?.value;
    expect(anchor).toBeDefined();
    expect(anchor?.download).toBe('employees-import-template.xlsx');
    expect(anchor?.download).not.toBe('employees-import-template.csv');
  });

  it('never downloads a .csv file', async () => {
    const mockBlob = new Blob(['fake xlsx content'], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const mockResponse = {
      ok: true,
      blob: vi.fn().mockResolvedValue(mockBlob),
    };
    mockFetch.mockResolvedValue(mockResponse as unknown as Response);

    const createElementSpy = vi.spyOn(document, 'createElement');

    await downloadImportTemplate();

    // Find all anchor elements that were created and verify none have .csv extension
    const anchors = createElementSpy.mock.results.filter((r) => r.value.tagName === 'A');
    for (const { value: anchor } of anchors) {
      expect(anchor.download).not.toContain('.csv');
    }
  });

  it('throws an error when fetch fails with non-ok response', async () => {
    const mockResponse = {
      ok: false,
      status: 500,
    };
    mockFetch.mockResolvedValue(mockResponse as unknown as Response);

    // Should throw an error
    await expect(downloadImportTemplate()).rejects.toThrow('Failed to download template (500)');
  });

  it('throws an error when network fails', async () => {
    mockFetch.mockRejectedValue(new Error('Network error'));

    // Should throw the network error
    await expect(downloadImportTemplate()).rejects.toThrow('Network error');
  });
});

// Test helper to create mock employees
function createMockEmployee(
  overrides: Partial<{
    id: string;
    fullName: string;
    email: string;
    employeeCode: string;
    jobGrade: string;
    employmentStatus: string;
    costCenterName: string | null;
  }> = {},
): Employee {
  const id = overrides.id ?? '1';
  return {
    id,
    employeeCode: `RKS-${id.padStart(3, '0')}`,
    fullName: 'John Doe',
    email: `${id}@example.com`,
    phone: null,
    jobGrade: 'associate',
    employmentStatus: 'permanent',
    costCenterId: 'cc-1',
    costCenterName: 'Engineering',
    managerId: null,
    managerName: null,
    joinDate: '2024-01-01',
    separationDate: null,
    probationEndDate: null,
    bankName: null,
    countryCode: 'ID',
    active: true,
    loginEmail: null,
    role: null,
    additionalRoles: [],
    ...overrides,
  };
}

describe('filterEmployees', () => {
  const employees = [
    createMockEmployee({
      id: '1',
      fullName: 'John Doe',
      jobGrade: 'associate',
      employmentStatus: 'permanent',
      costCenterName: 'Engineering',
    }),
    createMockEmployee({
      id: '2',
      fullName: 'Jane Smith',
      jobGrade: 'senior',
      employmentStatus: 'permanent',
      costCenterName: 'Engineering',
    }),
    createMockEmployee({
      id: '3',
      fullName: 'Bob Wilson',
      jobGrade: 'associate',
      employmentStatus: 'contract_1',
      costCenterName: 'Sales',
    }),
    createMockEmployee({
      id: '4',
      fullName: 'Alice Brown',
      jobGrade: 'manager',
      employmentStatus: 'permanent',
      costCenterName: 'Marketing',
    }),
  ];

  it('returns all employees when all filters are empty', () => {
    const filters: FilterState = {
      search: '',
      costCenterFilter: '',
      employmentFilter: '',
      jobGradeFilter: '',
    };
    const result = filterEmployees(employees, filters);
    expect(result).toHaveLength(4);
  });

  it('filters by costCenterName correctly', () => {
    const filters: FilterState = {
      search: '',
      costCenterFilter: 'Engineering',
      employmentFilter: '',
      jobGradeFilter: '',
    };
    const result = filterEmployees(employees, filters);
    expect(result).toHaveLength(2);
    expect(result.map((e) => e.fullName)).toContain('John Doe');
    expect(result.map((e) => e.fullName)).toContain('Jane Smith');
    expect(result.map((e) => e.fullName)).not.toContain('Bob Wilson');
    expect(result.map((e) => e.fullName)).not.toContain('Alice Brown');
  });

  it('filters by employmentStatus correctly', () => {
    const filters: FilterState = {
      search: '',
      costCenterFilter: '',
      employmentFilter: 'contract_1',
      jobGradeFilter: '',
    };
    const result = filterEmployees(employees, filters);
    expect(result).toHaveLength(1);
    expect(result[0].fullName).toBe('Bob Wilson');
  });

  it('filters by jobGrade correctly', () => {
    const filters: FilterState = {
      search: '',
      costCenterFilter: '',
      employmentFilter: '',
      jobGradeFilter: 'associate',
    };
    const result = filterEmployees(employees, filters);
    expect(result).toHaveLength(2);
    expect(result.map((e) => e.fullName)).toContain('John Doe');
    expect(result.map((e) => e.fullName)).toContain('Bob Wilson');
  });

  it('ands multiple filters - matching employee passes all', () => {
    const filters: FilterState = {
      search: '',
      costCenterFilter: 'Engineering',
      employmentFilter: 'permanent',
      jobGradeFilter: 'senior',
    };
    const result = filterEmployees(employees, filters);
    expect(result).toHaveLength(1);
    expect(result[0].fullName).toBe('Jane Smith');
  });

  it('ands multiple filters - mismatching any filter fails', () => {
    const filters: FilterState = {
      search: '',
      costCenterFilter: 'Engineering',
      employmentFilter: 'contract_1', // No contract_1 in Engineering
      jobGradeFilter: '',
    };
    const result = filterEmployees(employees, filters);
    expect(result).toHaveLength(0);
  });

  it('combines search with other filters', () => {
    const filters: FilterState = {
      search: 'John',
      costCenterFilter: 'Engineering',
      employmentFilter: '',
      jobGradeFilter: '',
    };
    const result = filterEmployees(employees, filters);
    expect(result).toHaveLength(1);
    expect(result[0].fullName).toBe('John Doe');
  });
});

describe('formatEmployeeUserRoles', () => {
  it('returns an em dash when the employee has no user account role', () => {
    expect(formatEmployeeUserRoles(null, [])).toBe('—');
  });

  it('formats a primary HR role as HR Manager', () => {
    expect(formatEmployeeUserRoles('hr', [])).toBe('HR Manager');
  });

  it('formats system_admin as Admin', () => {
    expect(formatEmployeeUserRoles('system_admin', [])).toBe('Admin');
  });

  it('includes additional roles after the primary role', () => {
    expect(formatEmployeeUserRoles('employee', ['manager', 'finance'])).toBe(
      'Employee + Manager, Finance',
    );
  });
});

describe('selectableAdditionalRoles', () => {
  it('excludes the primary role so it cannot be re-assigned as an additional role', () => {
    // Regression: a finance-primary employee requesting "finance" as an extra role
    // got silently dropped by the backend, reading as "no role added".
    const result = selectableAdditionalRoles('finance');
    expect(result).not.toContain('finance');
    expect(result).toEqual(['manager', 'director', 'interviewer']);
  });

  it('offers every assignable role when the primary role is not itself assignable', () => {
    const result = selectableAdditionalRoles('employee');
    expect(result).toEqual(['manager', 'director', 'finance', 'interviewer']);
  });

  it('offers every assignable role when the employee has no user account (null primary)', () => {
    const result = selectableAdditionalRoles(null);
    expect(result).toEqual(['manager', 'director', 'finance', 'interviewer']);
  });
});
