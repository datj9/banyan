/**
 * Tests for FeatureGuideChat:
 * - Hidden when no user is signed in.
 * - Opens panel; sends message; streams SSE deltas into the assistant bubble.
 * - Renders proposed action cards without executing until explicit submit.
 * - Surfaces an error banner when the stream emits an {error} payload.
 * - Sends the current route key derived from the pathname.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

// Mutable mock state so each test can reshape the auth + router context.
const authState: { user: { email: string } | null } = { user: { email: 'tester@example.com' } };
const routerState: { pathname: string } = { pathname: '/reimbursement/new' };

vi.mock('@/providers/auth', () => ({
  useAuth: () => ({ user: authState.user }),
}));

vi.mock('@tanstack/react-router', () => ({
  useRouterState: <T,>(opts: { select: (state: { location: { pathname: string } }) => T }): T =>
    opts.select({ location: { pathname: routerState.pathname } }),
}));

vi.mock('@/lib/api', () => ({
  getAccessToken: () => 'test-token',
}));

import { FeatureGuideChat } from '@/components/feature-guide-chat';

/**
 * Build a Response whose body is a ReadableStream emitting the given SSE
 * frames one chunk per microtask, then closing.
 */
function streamResponse(frames: string[]): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const frame of frames) controller.enqueue(encoder.encode(frame));
      controller.close();
    },
  });
  return new Response(body, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

describe('FeatureGuideChat', () => {
  beforeEach(() => {
    authState.user = { email: 'tester@example.com' };
    routerState.pathname = '/reimbursement/new';
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('does not render when the user is signed out', () => {
    authState.user = null;
    const { container } = render(<FeatureGuideChat />);
    expect(container.firstChild).toBeNull();
  });

  it('opens the panel when the floating button is clicked', () => {
    render(<FeatureGuideChat />);
    expect(screen.queryByRole('dialog', { name: /hr agent/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /open hr agent/i }));

    expect(screen.getByRole('dialog', { name: /hr agent/i })).toBeInTheDocument();
    expect(screen.getByText(/request annual leave tomorrow/i)).toBeInTheDocument();
    expect(screen.getByText(/submit reimbursement for lunch 120000 idr/i)).toBeInTheDocument();
  });

  it('streams SSE deltas into the assistant message', async () => {
    const fetchSpy = vi
      .spyOn(global, 'fetch')
      .mockResolvedValue(
        streamResponse([
          'data: {"delta":"Open "}\n\n',
          'data: {"delta":"the Reimbursement tab. "}\n\n',
          'data: {"delta":"Click \\"New\\"."}\n\n',
          'data: {"done":true}\n\n',
        ]),
      );

    render(<FeatureGuideChat />);
    fireEvent.click(screen.getByRole('button', { name: /open hr agent/i }));

    fireEvent.change(screen.getByRole('textbox', { name: /ask the hr agent/i }), {
      target: { value: 'How do I submit a reimbursement?' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^send$/i }));

    await waitFor(() => {
      expect(screen.getByTestId('feature-guide-messages').textContent).toContain(
        'Open the Reimbursement tab. Click "New".',
      );
    });

    expect(fetchSpy).toHaveBeenCalledOnce();
    const [, init] = fetchSpy.mock.calls[0]!;
    const requestInit = init as RequestInit;
    expect(requestInit.method).toBe('POST');
    const body = JSON.parse((requestInit.body as string) ?? '{}');
    expect(body.currentRoute).toBe('reimbursement.new');
    expect(body.messages).toEqual([{ role: 'user', content: 'How do I submit a reimbursement?' }]);
    expect((requestInit.headers as Record<string, string>)['Authorization']).toBe(
      'Bearer test-token',
    );
  });

  it('renders assistant markdown as formatted content', async () => {
    vi.spyOn(global, 'fetch').mockResolvedValue(
      streamResponse([
        'data: {"delta":"### Next steps\\n"}\n\n',
        'data: {"delta":"1. Open **Leave**.\\n"}\n\n',
        'data: {"delta":"2. Attach `supporting files`.\\n"}\n\n',
        'data: {"done":true}\n\n',
      ]),
    );

    render(<FeatureGuideChat />);
    fireEvent.click(screen.getByRole('button', { name: /open hr agent/i }));
    fireEvent.change(screen.getByRole('textbox', { name: /ask the hr agent/i }), {
      target: { value: 'How do I request leave?' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^send$/i }));

    expect(await screen.findByRole('heading', { name: /next steps/i })).toBeInTheDocument();
    expect(screen.getByText('Leave')).toHaveProperty('tagName', 'STRONG');
    expect(screen.getByText('supporting files')).toHaveProperty('tagName', 'CODE');
    expect(screen.queryByText(/### Next steps/)).not.toBeInTheDocument();
  });

  it('shows real-time analysis progress while waiting for the stream', async () => {
    vi.spyOn(global, 'fetch').mockReturnValue(new Promise<Response>(() => {}));

    render(<FeatureGuideChat />);
    fireEvent.click(screen.getByRole('button', { name: /open hr agent/i }));
    fireEvent.change(screen.getByRole('textbox', { name: /ask the hr agent/i }), {
      target: { value: 'Submit a reimbursement with receipt' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^send$/i }));

    expect(await screen.findByRole('status')).toHaveTextContent(/Analyzing request/i);
  });

  it('renders an error banner when the stream emits an error payload', async () => {
    vi.spyOn(global, 'fetch').mockResolvedValue(
      streamResponse(['data: {"error":"AI service not configured"}\n\n']),
    );

    render(<FeatureGuideChat />);
    fireEvent.click(screen.getByRole('button', { name: /open hr agent/i }));
    fireEvent.change(screen.getByRole('textbox', { name: /ask the hr agent/i }), {
      target: { value: 'help' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^send$/i }));

    await waitFor(() => {
      expect(screen.getByText(/ai service not configured/i)).toBeInTheDocument();
    });
  });

  it('omits currentRoute when the pathname does not map to a known feature', async () => {
    routerState.pathname = '/some/unmapped/route';
    const fetchSpy = vi
      .spyOn(global, 'fetch')
      .mockResolvedValue(streamResponse(['data: {"done":true}\n\n']));

    render(<FeatureGuideChat />);
    fireEvent.click(screen.getByRole('button', { name: /open hr agent/i }));
    fireEvent.change(screen.getByRole('textbox', { name: /ask the hr agent/i }), {
      target: { value: 'hi' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^send$/i }));

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledOnce();
    });
    const body = JSON.parse(((fetchSpy.mock.calls[0]![1] as RequestInit).body as string) ?? '{}');
    expect(body.currentRoute).toBeUndefined();
  });

  it('renders an action card from SSE and does not execute on receive', async () => {
    const action = {
      type: 'agent_action',
      actionId: 'action-1',
      kind: 'create_leave',
      title: 'Review leave request',
      summary: 'Annual leave from 2026-06-03 to 2026-06-04.',
      routeAfterSuccess: '/leave',
      fields: { leaveType: 'annual', startDate: '2026-06-03', endDate: '2026-06-04' },
      missingFields: [],
    };
    const fetchSpy = vi
      .spyOn(global, 'fetch')
      .mockResolvedValue(streamResponse([`data: ${JSON.stringify({ action })}\n\n`]));

    render(<FeatureGuideChat />);
    fireEvent.click(screen.getByRole('button', { name: /open hr agent/i }));
    fireEvent.change(screen.getByRole('textbox', { name: /ask the hr agent/i }), {
      target: { value: 'Request annual leave' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^send$/i }));

    await waitFor(() => {
      expect(screen.getByText('Review leave request')).toBeInTheDocument();
    });
    expect(screen.getByText(/Annual leave from 2026-06-03/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /submit review leave request/i })).toBeEnabled();
    expect(fetchSpy).toHaveBeenCalledOnce();
  });

  it('disables submit while an action has missing fields', async () => {
    const action = {
      type: 'agent_action',
      actionId: 'action-2',
      kind: 'create_reimbursement',
      title: 'Review reimbursement',
      summary: 'Lunch claim.',
      routeAfterSuccess: '/reimbursement',
      fields: { category: 'meals' },
      missingFields: ['amountIdr'],
      warnings: ['Receipt upload is not supported in chat.'],
    };
    vi.spyOn(global, 'fetch').mockResolvedValue(
      streamResponse([`data: ${JSON.stringify({ action })}\n\n`]),
    );

    render(<FeatureGuideChat />);
    fireEvent.click(screen.getByRole('button', { name: /open hr agent/i }));
    fireEvent.change(screen.getByRole('textbox', { name: /ask the hr agent/i }), {
      target: { value: 'Submit reimbursement' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^send$/i }));

    await waitFor(() => {
      expect(screen.getByText('Missing fields')).toBeInTheDocument();
    });
    expect(screen.getByText('amountIdr')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /submit review reimbursement/i })).toBeDisabled();
  });

  it('submits an action only when the review submit button is clicked', async () => {
    const action = {
      type: 'agent_action',
      actionId: 'action-3',
      kind: 'create_travel',
      title: 'Review travel request',
      summary: 'Trip to Singapore.',
      routeAfterSuccess: '/travel',
      fields: { destination: 'Singapore', startDate: '2026-07-01', endDate: '2026-07-04' },
      missingFields: [],
    };
    const fetchSpy = vi
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(streamResponse([`data: ${JSON.stringify({ action })}\n\n`]))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ok: true,
            kind: 'create_travel',
            entityId: 'trip-1',
            status: 'pending',
            message: 'Travel request submitted.',
            route: '/travel',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );

    render(<FeatureGuideChat />);
    fireEvent.click(screen.getByRole('button', { name: /open hr agent/i }));
    fireEvent.change(screen.getByRole('textbox', { name: /ask the hr agent/i }), {
      target: { value: 'Create travel request' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^send$/i }));

    await waitFor(() => {
      expect(screen.getByText('Review travel request')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /submit review travel request/i }));

    await waitFor(() => {
      expect(screen.getByText(/Travel request submitted./)).toBeInTheDocument();
    });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const executeBody = JSON.parse((fetchSpy.mock.calls[1]![1] as RequestInit).body as string);
    expect(fetchSpy.mock.calls[1]![0]).toBe('/api/feature-guide/actions/execute');
    expect(executeBody).toEqual({
      kind: 'create_travel',
      fields: action.fields,
      clientActionId: 'action-3',
    });
  });

  it('keeps the action card when execution fails', async () => {
    const action = {
      type: 'agent_action',
      actionId: 'action-4',
      kind: 'create_leave',
      title: 'Review leave request',
      summary: 'Annual leave.',
      routeAfterSuccess: '/leave',
      fields: { leaveType: 'annual', startDate: '2026-06-03', endDate: '2026-06-04' },
      missingFields: [],
    };
    vi.spyOn(global, 'fetch')
      .mockResolvedValueOnce(streamResponse([`data: ${JSON.stringify({ action })}\n\n`]))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ message: 'Insufficient annual balance' }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        }),
      );

    render(<FeatureGuideChat />);
    fireEvent.click(screen.getByRole('button', { name: /open hr agent/i }));
    fireEvent.change(screen.getByRole('textbox', { name: /ask the hr agent/i }), {
      target: { value: 'Request leave' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^send$/i }));

    await waitFor(() => {
      expect(screen.getByText('Review leave request')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /submit review leave request/i }));

    await waitFor(() => {
      expect(screen.getByText(/Insufficient annual balance/)).toBeInTheDocument();
    });
    expect(screen.getByText('Review leave request')).toBeInTheDocument();
  });
});
