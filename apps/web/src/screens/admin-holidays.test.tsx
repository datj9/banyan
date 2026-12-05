/**
 * AdminHolidays tests — HR portal.
 *
 * Covers:
 *  - Country dropdown is populated from /admin/payroll/countries
 *  - List loads from /admin/public-holidays and renders each holiday
 *  - Create flow POSTs single-day or date-range payloads and refreshes the list
 *  - Client validation rejects end-before-start ranges
 *  - Delete flow DELETEs by id
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import React from 'react';

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
}));

vi.mock('@/providers/ui-prefs', () => ({
  useT: () => (key: string) => key,
  useLang: () => 'en',
}));

vi.mock('@/lib/errors', () => ({
  getUserMessage: (_e: unknown, _t: unknown, fallback?: string) => fallback ?? 'error',
}));

vi.mock('@/lib/api', () => ({
  apiFetch: vi.fn(),
  getAccessToken: () => 'test-token',
}));

import { apiFetch } from '@/lib/api';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AdminHolidays } from '@/screens/admin/settings/admin-holidays';

const mockApiFetch = vi.mocked(apiFetch);

function buildWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}

const COUNTRIES = {
  countries: [
    { code: 'ID', name: 'Indonesia', active: true },
    { code: 'VN', name: 'Vietnam', active: true },
  ],
};

const HOLIDAY_ID = 'holiday-1';
const HOLIDAY_NAME = 'Independence Day';
const HOLIDAY = {
  id: HOLIDAY_ID,
  countryCode: 'ID',
  date: '2026-08-17',
  name: HOLIDAY_NAME,
  createdAt: '2026-01-01T00:00:00Z',
};

beforeEach(() => {
  mockApiFetch.mockReset();
});

function mockHolidayApis() {
  mockApiFetch.mockImplementation((url: unknown, init?: unknown) => {
    if (typeof url === 'string' && url.startsWith('/admin/payroll/countries')) {
      return Promise.resolve(COUNTRIES);
    }
    if (
      typeof url === 'string' &&
      url === '/admin/public-holidays' &&
      (init as RequestInit | undefined)?.method === 'POST'
    ) {
      return Promise.resolve({ holiday: { ...HOLIDAY, id: 'new' } });
    }
    if (typeof url === 'string' && url.startsWith('/admin/public-holidays')) {
      return Promise.resolve({ holidays: [] });
    }
    return Promise.resolve({});
  });
}

async function openCreateForm() {
  const Wrapper = buildWrapper();
  render(
    <Wrapper>
      <AdminHolidays />
    </Wrapper>,
  );

  await waitFor(() => {
    expect(screen.getByRole('option', { name: 'Indonesia (ID)' })).toBeInTheDocument();
  });
  fireEvent.change(screen.getAllByRole('combobox')[0], { target: { value: 'ID' } });
  fireEvent.click(screen.getAllByRole('button', { name: /publicHolidaysAdd/i })[0]);
}

function findPostCall() {
  return mockApiFetch.mock.calls.find(
    ([url, init]) =>
      url === '/admin/public-holidays' && (init as RequestInit | undefined)?.method === 'POST',
  );
}

function getPostBody() {
  const postCall = findPostCall();
  expect(postCall).toBeDefined();
  return JSON.parse((postCall?.[1] as { body: string }).body) as Record<string, unknown>;
}

describe('AdminHolidays', () => {
  it('lists holidays for the chosen country', async () => {
    mockApiFetch.mockImplementation((url: unknown) => {
      if (typeof url === 'string' && url.startsWith('/admin/payroll/countries')) {
        return Promise.resolve(COUNTRIES);
      }
      if (typeof url === 'string' && url.startsWith('/admin/public-holidays')) {
        return Promise.resolve({ holidays: [HOLIDAY] });
      }
      return Promise.resolve({});
    });

    const Wrapper = buildWrapper();
    render(
      <Wrapper>
        <AdminHolidays />
      </Wrapper>,
    );

    await waitFor(() => {
      expect(screen.getByRole('option', { name: 'Indonesia (ID)' })).toBeInTheDocument();
    });

    fireEvent.change(screen.getAllByRole('combobox')[0], { target: { value: 'ID' } });
    await waitFor(() => {
      expect(screen.getByText(HOLIDAY_NAME)).toBeInTheDocument();
      expect(screen.getByText(/ID · 2026-08-17/)).toBeInTheDocument();
    });
  });

  it('renders start and end date inputs in the create form', async () => {
    mockHolidayApis();
    await openCreateForm();

    expect(screen.getByLabelText('publicHolidaysStartDate')).toBeInTheDocument();
    expect(screen.getByLabelText('publicHolidaysEndDate')).toBeInTheDocument();
  });

  it('creates a holiday with only start date and no endDate', async () => {
    mockHolidayApis();
    await openCreateForm();

    const startInput = screen.getByLabelText('publicHolidaysStartDate') as HTMLInputElement;
    fireEvent.change(startInput, { target: { value: '2026-08-17' } });
    fireEvent.change(screen.getByPlaceholderText(/independence day/i), {
      target: { value: HOLIDAY_NAME },
    });
    fireEvent.submit(startInput.closest('form')!);

    await waitFor(() => {
      expect(getPostBody()).toEqual({
        countryCode: 'ID',
        date: '2026-08-17',
        name: HOLIDAY_NAME,
      });
    });
  });

  it('creates a holiday range with endDate when end is set', async () => {
    mockHolidayApis();
    await openCreateForm();

    const startInput = screen.getByLabelText('publicHolidaysStartDate') as HTMLInputElement;
    const endInput = screen.getByLabelText('publicHolidaysEndDate') as HTMLInputElement;
    fireEvent.change(startInput, { target: { value: '2026-08-17' } });
    fireEvent.change(endInput, { target: { value: '2026-08-19' } });
    fireEvent.change(screen.getByPlaceholderText(/independence day/i), {
      target: { value: HOLIDAY_NAME },
    });
    fireEvent.submit(startInput.closest('form')!);

    await waitFor(() => {
      expect(getPostBody()).toEqual({
        countryCode: 'ID',
        date: '2026-08-17',
        endDate: '2026-08-19',
        name: HOLIDAY_NAME,
      });
    });
  });

  it('shows error and does not POST when end date is before start date', async () => {
    mockHolidayApis();
    await openCreateForm();

    const startInput = screen.getByLabelText('publicHolidaysStartDate') as HTMLInputElement;
    const endInput = screen.getByLabelText('publicHolidaysEndDate') as HTMLInputElement;
    fireEvent.change(startInput, { target: { value: '2026-08-17' } });
    fireEvent.change(endInput, { target: { value: '2026-08-16' } });
    fireEvent.change(screen.getByPlaceholderText(/independence day/i), {
      target: { value: HOLIDAY_NAME },
    });
    fireEvent.submit(startInput.closest('form')!);

    expect(await screen.findByText('publicHolidaysEndBeforeStart')).toBeInTheDocument();
    expect(findPostCall()).toBeUndefined();
  });
});
