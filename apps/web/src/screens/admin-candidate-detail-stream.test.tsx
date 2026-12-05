/**
 * AdminCandidateDetail streaming analysis tests.
 *
 * Covers:
 * - Upload auto-starts streamed analysis after upload succeeds
 * - Shows analysis timeline + read-only partial summary fields while streaming
 * - Renders completed summary only after done event (refetch resolves persisted row)
 * - Resummarize uses streamed analysis and handles failure without replacing existing summary
 * - Controls are disabled during active stream
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import React from 'react';

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  useParams: () => ({ id: 'cand-1' }),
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

vi.mock('@/providers/auth', () => ({
  useAuth: () => ({ user: { id: 'user-1', role: 'hr' } }),
}));

vi.mock('@/lib/feature-flags', () => ({
  isRecruitmentLifecycleV2Enabled: () => false,
}));

const mockApiFetch = vi.fn();
const mockApiStreamFetch = vi.fn();
const mockFetch = vi.fn();

vi.mock('@/lib/api', () => ({
  apiFetch: (...args: unknown[]) => mockApiFetch(...args),
  apiStreamFetch: (...args: unknown[]) => mockApiStreamFetch(...args),
  getAccessToken: vi.fn(() => 'tok-123'),
}));

// Stub lifecycle action components to avoid deep dependency trees
vi.mock('@/components/recruitment/lifecycle-actions', () => ({
  MoveToInterviewingDialog: () => null,
  ScheduleRoundForm: () => null,
}));
vi.mock('@/components/recruitment/round-actions', () => ({
  FeedbackForm: () => null,
  RoundActionsBar: () => null,
}));
vi.mock('@/components/recruitment/offer-actions', () => ({
  SendOfferModal: () => null,
  OfferDetailPanel: () => null,
}));
vi.mock('@/components/recruitment/reject-withdraw-actions', () => ({
  RejectButton: () => null,
  WithdrawButton: () => null,
}));
vi.mock('@/components/recruitment/become-employee-wizard', () => ({
  BecomeEmployeeWizard: () => null,
}));

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  AdminCandidateDetail,
  CV_ANALYZE_STREAM_PATH,
} from '@/screens/admin/recruitment/admin-candidate-detail';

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

const BASE_CANDIDATE = {
  id: 'cand-1',
  fullName: 'Dave Q',
  email: 'dave@y.com',
  phone: null,
  positionApplied: 'Engineer',
  source: null,
  notes: null,
  stage: 'new' as const,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

const BASE_FILE = {
  id: 'file-1',
  candidateId: 'cand-1',
  kind: 'cv' as const,
  originalName: 'dave-cv.pdf',
  contentType: 'application/pdf',
  sizeBytes: 1024,
  uploadedAt: '2026-01-01T00:00:00Z',
};

const DETAIL_NO_SUMMARY = {
  candidate: BASE_CANDIDATE,
  files: [BASE_FILE],
  latestSummary: null,
};

const DETAIL_COMPLETED_SUMMARY = {
  candidate: BASE_CANDIDATE,
  files: [BASE_FILE],
  latestSummary: {
    id: 'sum-1',
    status: 'completed' as const,
    keySkills: ['Python', 'Django'],
    experienceYears: 4,
    education: [{ degree: 'BSc', institution: 'UX Uni' }],
    languages: ['English'],
    achievements: ['Led team of 5'],
    rawSummary: 'Experienced backend engineer.',
    errorMessage: null,
    createdAt: '2026-01-02T00:00:00Z',
  },
};

// Global fetch mock for file upload
beforeEach(() => {
  vi.clearAllMocks();
  // Default detail: candidate + file, no summary
  mockApiFetch.mockResolvedValue(DETAIL_NO_SUMMARY);
  // Global fetch for the upload endpoint
  global.fetch = mockFetch;
  mockFetch.mockResolvedValue({
    ok: true,
    json: () => Promise.resolve({ id: 'file-2' }),
  });
});

describe('CV_ANALYZE_STREAM_PATH', () => {
  it('builds the correct endpoint path', () => {
    expect(CV_ANALYZE_STREAM_PATH('cand-1', 'file-1')).toBe(
      '/admin/candidates/cand-1/files/file-1/analyze/stream',
    );
  });
});

describe('AdminCandidateDetail — streaming analysis', () => {
  it('upload auto-starts streamed analysis after upload succeeds', async () => {
    let holdController!: ReadableStreamDefaultController<Uint8Array>;
    const readable = new ReadableStream<Uint8Array>({
      start(controller) {
        holdController = controller;
      },
    });
    mockApiStreamFetch.mockResolvedValue(new Response(readable, { status: 200 }));

    render(<AdminCandidateDetail />, { wrapper: buildWrapper() });
    await waitFor(() => expect(screen.queryAllByText('Dave Q').length).toBeGreaterThan(0));

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    const fakeFile = new File(['%PDF-1'], 'new-cv.pdf', { type: 'application/pdf' });
    Object.defineProperty(fileInput, 'files', { value: [fakeFile], configurable: true });
    fireEvent.change(fileInput);

    // Analysis stream should have been started (apiStreamFetch called)
    await waitFor(() => expect(mockApiStreamFetch).toHaveBeenCalledTimes(1));
    expect(mockApiStreamFetch.mock.calls[0][0]).toContain('/analyze/stream');

    holdController.close();
  });

  it('shows analysis timeline labels while streaming', async () => {
    const encoder = new TextEncoder();
    let holdController!: ReadableStreamDefaultController<Uint8Array>;
    const readable = new ReadableStream<Uint8Array>({
      start(controller) {
        holdController = controller;
        controller.enqueue(
          encoder.encode('event: status\ndata: {"step":"analysis_requested"}\n\n'),
        );
      },
    });
    mockApiStreamFetch.mockResolvedValue(new Response(readable, { status: 200 }));

    render(<AdminCandidateDetail />, { wrapper: buildWrapper() });
    await waitFor(() => expect(screen.queryAllByText('Dave Q').length).toBeGreaterThan(0));

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    const fakeFile = new File(['%PDF-2'], 'cv2.pdf', { type: 'application/pdf' });
    Object.defineProperty(fileInput, 'files', { value: [fakeFile], configurable: true });
    fireEvent.change(fileInput);

    await waitFor(() =>
      expect(screen.queryAllByText('cvAnalysisInProgress').length).toBeGreaterThan(0),
    );
    expect(screen.queryAllByText('cvAnalysisStep_analysis_requested').length).toBeGreaterThan(0);

    holdController.close();
  });

  it('shows partial summary fields as they arrive', async () => {
    mockApiStreamFetch.mockResolvedValue(
      buildSseResponse([
        'event: status\ndata: {"step":"analysis_requested"}\n\n',
        'event: partial\ndata: {"keySkills":["React","Node"],"experienceYears":3}\n\n',
        // no done — holds open
      ]),
    );

    render(<AdminCandidateDetail />, { wrapper: buildWrapper() });
    await waitFor(() => expect(screen.queryAllByText('Dave Q').length).toBeGreaterThan(0));

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    const fakeFile = new File(['%PDF-3'], 'cv3.pdf', { type: 'application/pdf' });
    Object.defineProperty(fileInput, 'files', { value: [fakeFile], configurable: true });
    fireEvent.change(fileInput);

    await waitFor(() => expect(screen.queryAllByText('React, Node').length).toBeGreaterThan(0));
  });

  it('renders completed summary only after done event (refetch resolves persisted row)', async () => {
    // After done, apiFetch returns the detail with a completed summary
    let refetchCount = 0;
    mockApiFetch.mockImplementation(() => {
      refetchCount += 1;
      if (refetchCount === 1) return Promise.resolve(DETAIL_NO_SUMMARY);
      return Promise.resolve(DETAIL_COMPLETED_SUMMARY);
    });

    const donePayload = JSON.stringify({ status: 'completed' });
    mockApiStreamFetch.mockResolvedValue(
      buildSseResponse([
        'event: status\ndata: {"step":"analysis_requested"}\n\n',
        `event: done\ndata: ${donePayload}\n\n`,
      ]),
    );

    render(<AdminCandidateDetail />, { wrapper: buildWrapper() });
    await waitFor(() => expect(screen.queryAllByText('Dave Q').length).toBeGreaterThan(0));

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    const fakeFile = new File(['%PDF-4'], 'cv4.pdf', { type: 'application/pdf' });
    Object.defineProperty(fileInput, 'files', { value: [fakeFile], configurable: true });
    fireEvent.change(fileInput);

    // After done the component refetches; wait for completed summary content to appear
    await waitFor(() =>
      expect(screen.queryAllByText('Experienced backend engineer.').length).toBeGreaterThan(0),
    );
    // Experience years from persisted summary
    expect(screen.queryAllByText(/4/).length).toBeGreaterThan(0);
  });

  it('retry handles failure without replacing existing completed summary', async () => {
    // Start with a completed summary already in place
    mockApiFetch.mockResolvedValue(DETAIL_COMPLETED_SUMMARY);

    // Stream fails with error event
    mockApiStreamFetch.mockResolvedValue(
      buildSseResponse([
        'event: status\ndata: {"step":"loading_cv_file"}\n\n',
        'event: error\ndata: {"code":"cv_analysis_failed","message":"Analysis failed"}\n\n',
      ]),
    );

    render(<AdminCandidateDetail />, { wrapper: buildWrapper() });
    await waitFor(() =>
      expect(screen.queryAllByText('Experienced backend engineer.').length).toBeGreaterThan(0),
    );

    // Click resummarize
    const resummarizeButton = screen
      .queryAllByText('resummarize')
      .map((el) => el.closest('button'))
      .find(Boolean);
    expect(resummarizeButton).toBeDefined();
    fireEvent.click(resummarizeButton!);

    // Error should appear
    await waitFor(() => expect(screen.queryAllByText('Analysis failed').length).toBeGreaterThan(0));

    // Existing completed summary still visible (not replaced)
    expect(screen.queryAllByText('Experienced backend engineer.').length).toBeGreaterThan(0);
  });

  it('disables file controls while stream is active', async () => {
    let holdController!: ReadableStreamDefaultController<Uint8Array>;
    const readable = new ReadableStream<Uint8Array>({
      start(controller) {
        holdController = controller;
      },
    });
    mockApiStreamFetch.mockResolvedValue(new Response(readable, { status: 200 }));

    render(<AdminCandidateDetail />, { wrapper: buildWrapper() });
    await waitFor(() => expect(screen.queryAllByText('Dave Q').length).toBeGreaterThan(0));

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    const fakeFile = new File(['%PDF-5'], 'cv5.pdf', { type: 'application/pdf' });
    Object.defineProperty(fileInput, 'files', { value: [fakeFile], configurable: true });
    fireEvent.change(fileInput);

    await waitFor(() =>
      expect(screen.queryAllByText('cvAnalysisInProgress').length).toBeGreaterThan(0),
    );

    // Upload button should be disabled
    const uploadButton = screen
      .queryAllByText('uploadCV')
      .map((el) => el.closest('button'))
      .find(Boolean);
    expect(uploadButton).toBeDefined();
    expect(uploadButton!.disabled).toBe(true);

    holdController.close();
  });
});
