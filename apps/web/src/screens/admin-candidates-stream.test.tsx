/**
 * AdminCandidates streaming CV scan tests.
 *
 * Covers:
 * - Shows scan timeline steps while streaming
 * - Shows partial fields as they arrive
 * - Opens add-candidate form and prefills only after done event
 * - Shows error and does NOT open form on stream failure
 * - Scan controls are disabled while stream is active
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
  getUserMessage: (_err: unknown, _t: unknown, fallback?: string) => fallback ?? 'unexpectedError',
}));

vi.mock('@/lib/date-format', () => ({
  formatDate: (iso: string) => iso.slice(0, 10),
  useDateFormat: () => 'YYYY-MM-DD',
}));

const mockApiFetch = vi.fn();
const mockApiStreamFetch = vi.fn();

vi.mock('@/lib/api', () => ({
  apiFetch: (...args: unknown[]) => mockApiFetch(...args),
  apiStreamFetch: (...args: unknown[]) => mockApiStreamFetch(...args),
  getAccessToken: vi.fn(() => null),
}));

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AdminCandidates } from '@/screens/admin/recruitment/admin-candidates';

function buildWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}

/** Build a Response whose body is a ReadableStream emitting SSE frames. */
function buildSseResponse(frames: string[]): Response {
  const encoder = new TextEncoder();
  let frameIndex = 0;
  const readable = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (frameIndex >= frames.length) {
        controller.close();
        return;
      }
      controller.enqueue(encoder.encode(frames[frameIndex]));
      frameIndex += 1;
    },
  });
  return new Response(readable, { status: 200 });
}

const SAMPLE_CANDIDATES = {
  candidates: [
    {
      id: 'c-1',
      fullName: 'Alice Lim',
      email: 'alice@example.com',
      phone: null,
      positionApplied: 'Engineer',
      source: null,
      notes: null,
      stage: 'new',
      createdAt: '2026-01-01T00:00:00Z',
      jobOpeningId: null,
    },
  ],
  total: 1,
  page: 1,
  pageSize: 25,
};

beforeEach(() => {
  vi.clearAllMocks();
  // Default: list query resolves, job-openings query resolves
  mockApiFetch.mockImplementation((path: string) => {
    if ((path as string).startsWith('/admin/candidates')) return Promise.resolve(SAMPLE_CANDIDATES);
    if ((path as string).includes('job-openings')) return Promise.resolve({ jobOpenings: [] });
    return Promise.resolve({});
  });
});

/** Wait until the CV scan button (t('cvScan')) is visible */
async function waitForScanButton() {
  await waitFor(() => expect(screen.queryAllByText('cvScan').length).toBeGreaterThan(0));
}

/** Trigger a file change on the hidden cv file input */
function triggerFileInput(fileName: string) {
  const fileInput = document.querySelector('input[type="file"][accept*="pdf"]') as HTMLInputElement;
  const fakeFile = new File(['%PDF'], fileName, { type: 'application/pdf' });
  Object.defineProperty(fileInput, 'files', { value: [fakeFile], configurable: true });
  fireEvent.change(fileInput);
}

describe('AdminCandidates — streaming CV scan', () => {
  it('shows timeline step labels while stream is active', async () => {
    let resolveStream!: () => void;
    const streamCompleted = new Promise<void>((resolve) => {
      resolveStream = resolve;
    });
    const encoder = new TextEncoder();
    const readable = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('event: status\ndata: {"step":"upload_received"}\n\n'));
        streamCompleted.then(() => controller.close());
      },
    });
    mockApiStreamFetch.mockResolvedValue(new Response(readable, { status: 200 }));

    render(<AdminCandidates />, { wrapper: buildWrapper() });
    await waitForScanButton();
    triggerFileInput('cv1.pdf');

    await waitFor(() =>
      expect(screen.queryAllByText('cvScanInProgress').length).toBeGreaterThan(0),
    );
    expect(screen.queryAllByText('cvScanStep_upload_received').length).toBeGreaterThan(0);

    resolveStream();
  });

  it('shows partial fields as they arrive in the stream', async () => {
    mockApiStreamFetch.mockResolvedValue(
      buildSseResponse([
        'event: status\ndata: {"step":"upload_received"}\n\n',
        'event: partial\ndata: {"fullName":"Bob Smith","email":"bob@x.com"}\n\n',
      ]),
    );

    render(<AdminCandidates />, { wrapper: buildWrapper() });
    await waitForScanButton();
    triggerFileInput('cv2.pdf');

    await waitFor(() => expect(screen.queryAllByText('Bob Smith').length).toBeGreaterThan(0));
    expect(screen.queryAllByText('bob@x.com').length).toBeGreaterThan(0);
  });

  it('opens add-candidate form prefilled only after done event', async () => {
    const donePayload = JSON.stringify({
      fullName: 'Carol D',
      email: 'carol@y.com',
      phone: '+1234',
      positionApplied: 'Designer',
      skills: ['Figma'],
      summary: 'Expert',
    });
    mockApiStreamFetch.mockResolvedValue(
      buildSseResponse([
        'event: status\ndata: {"step":"upload_received"}\n\n',
        `event: done\ndata: ${donePayload}\n\n`,
      ]),
    );

    render(<AdminCandidates />, { wrapper: buildWrapper() });
    await waitForScanButton();
    triggerFileInput('cv3.pdf');

    // After done, the prefilled form name input should appear
    await waitFor(() => {
      const nameInput = document.querySelector('input[value="Carol D"]');
      expect(nameInput).not.toBeNull();
    });
    // Prefilled email input should also be present
    const emailInput = document.querySelector('input[value="carol@y.com"]');
    expect(emailInput).not.toBeNull();
  });

  it('shows error and does not open form on stream failure', async () => {
    mockApiStreamFetch.mockResolvedValue(
      buildSseResponse([
        'event: status\ndata: {"step":"validating_file"}\n\n',
        'event: error\ndata: {"code":"cv_scan_failed","message":"Scan failed"}\n\n',
      ]),
    );

    render(<AdminCandidates />, { wrapper: buildWrapper() });
    await waitForScanButton();
    triggerFileInput('cv4.pdf');

    await waitFor(() => expect(screen.queryAllByText('Scan failed').length).toBeGreaterThan(0));
    // The add form must NOT have opened (no prefilled name input visible)
    expect(document.querySelector('input[value=""]')).toBeDefined(); // text inputs present (filters)
    expect(document.querySelector('form')).toBeNull(); // CandidateForm must NOT be rendered
  });

  it('disables scan controls while stream is active', async () => {
    let holdController!: ReadableStreamDefaultController<Uint8Array>;
    const readable = new ReadableStream<Uint8Array>({
      start(controller) {
        holdController = controller;
      },
    });
    mockApiStreamFetch.mockResolvedValue(new Response(readable, { status: 200 }));

    render(<AdminCandidates />, { wrapper: buildWrapper() });
    await waitForScanButton();
    triggerFileInput('cv5.pdf');

    await waitFor(() =>
      expect(screen.queryAllByText('cvScanInProgress').length).toBeGreaterThan(0),
    );

    // The scan button should now be disabled (shows 'scanning' text while active)
    const scanningButton = screen
      .queryAllByText('scanning')
      .map((el) => el.closest('button'))
      .find(Boolean);
    expect(scanningButton).toBeDefined();
    expect(scanningButton!.disabled).toBe(true);

    holdController.close();
  });
});
