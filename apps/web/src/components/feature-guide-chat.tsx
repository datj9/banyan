import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { useRouterState } from '@tanstack/react-router';
import { Loader2, Sparkles, Send, X } from 'lucide-react';
import { useAuth } from '@/providers/auth';
import { getAccessToken } from '@/lib/api';

/**
 * Floating, role-aware HR agent.
 *
 * Chat streams suggestions from POST /api/feature-guide/chat. ACTION payloads
 * render as review cards only; writes happen only after explicit user submit to
 * POST /api/feature-guide/actions/execute.
 */
type AgentActionKind = 'create_leave' | 'create_reimbursement' | 'create_travel';

type ActionStatus = 'idle' | 'submitting' | 'success' | 'error';

interface AgentActionDraft {
  type: 'agent_action';
  actionId: string;
  kind: AgentActionKind;
  title: string;
  summary: string;
  routeAfterSuccess: '/leave' | '/reimbursement' | '/travel';
  fields: Record<string, unknown>;
  missingFields: string[];
  warnings?: string[];
}

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  action?: AgentActionDraft;
  actionStatus?: ActionStatus;
  actionError?: string | null;
  actionResultMessage?: string;
}

const PATH_TO_ROUTE_KEY: ReadonlyArray<{ match: RegExp; key: string }> = [
  { match: /^\/home$/, key: 'home' },
  { match: /^\/profile\/change-password$/, key: 'profile.changePassword' },
  { match: /^\/profile$/, key: 'profile' },
  { match: /^\/feedback$/, key: 'feedback' },
  { match: /^\/reimbursement\/new$/, key: 'reimbursement.new' },
  { match: /^\/reimbursement(\/.+)?$/, key: 'reimbursement' },
  { match: /^\/leave\/new$/, key: 'leave.new' },
  { match: /^\/leave\/audit$/, key: 'leave.audit' },
  { match: /^\/leave(\/.+)?$/, key: 'leave' },
  { match: /^\/travel\/new$/, key: 'travel.new' },
  { match: /^\/travel(\/.+)?$/, key: 'travel' },
  { match: /^\/payslip$/, key: 'payslip' },
  { match: /^\/approvals$/, key: 'approvals' },
  { match: /^\/team$/, key: 'team' },
  { match: /^\/interviewer\/my-interviews$/, key: 'interviewer.myInterviews' },
  { match: /^\/admin\/invite$/, key: 'admin.invite' },
  { match: /^\/admin\/employees\/import$/, key: 'admin.employees.import' },
  { match: /^\/admin\/employees(\/.+)?$/, key: 'admin.employees' },
  { match: /^\/admin\/workflows$/, key: 'admin.workflows' },
  { match: /^\/admin\/leave-policy$/, key: 'admin.leavePolicy' },
  { match: /^\/admin\/reports$/, key: 'admin.reports' },
  { match: /^\/admin\/permissions$/, key: 'admin.permissions' },
];

function pathnameToRouteKey(pathname: string): string | undefined {
  for (const entry of PATH_TO_ROUTE_KEY) {
    if (entry.match.test(pathname)) return entry.key;
  }
  return undefined;
}

function isAgentAction(value: unknown): value is AgentActionDraft {
  if (!value || typeof value !== 'object') return false;
  const action = value as Partial<AgentActionDraft>;
  return (
    action.type === 'agent_action' &&
    typeof action.actionId === 'string' &&
    (action.kind === 'create_leave' ||
      action.kind === 'create_reimbursement' ||
      action.kind === 'create_travel') &&
    typeof action.title === 'string' &&
    typeof action.summary === 'string' &&
    (action.routeAfterSuccess === '/leave' ||
      action.routeAfterSuccess === '/reimbursement' ||
      action.routeAfterSuccess === '/travel') &&
    !!action.fields &&
    typeof action.fields === 'object' &&
    !Array.isArray(action.fields) &&
    Array.isArray(action.missingFields)
  );
}

function parseSseDataPayload(raw: string): {
  delta?: string;
  done?: boolean;
  error?: string;
  action?: AgentActionDraft;
  progress?: string;
} | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  try {
    const parsed = JSON.parse(trimmed) as {
      delta?: string;
      done?: boolean;
      error?: string;
      action?: unknown;
      progress?: string;
    };
    return {
      delta: parsed.delta,
      done: parsed.done,
      error: parsed.error,
      action: isAgentAction(parsed.action) ? parsed.action : undefined,
      progress: parsed.progress,
    };
  } catch {
    return null;
  }
}

export function FeatureGuideChat() {
  const { user } = useAuth();
  const pathname = useRouterState({ select: (state) => state.location.pathname });

  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [streamProgress, setStreamProgress] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const currentRouteKey = useMemo(() => pathnameToRouteKey(pathname), [pathname]);

  const executeAction = useCallback(async (messageIndex: number, action: AgentActionDraft) => {
    if (action.missingFields.length > 0) return;

    setMessages((previous) =>
      previous.map((message, index) =>
        index === messageIndex
          ? { ...message, actionStatus: 'submitting', actionError: null }
          : message,
      ),
    );

    try {
      const token = getAccessToken();
      const response = await fetch('/api/feature-guide/actions/execute', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          kind: action.kind,
          fields: action.fields,
          clientActionId: action.actionId,
        }),
      });

      const data = (await response.json().catch(() => ({}))) as { message?: string };
      if (!response.ok) throw new Error(data.message ?? `request failed (${response.status})`);

      setMessages((previous) =>
        previous.map((message, index) =>
          index === messageIndex
            ? {
                ...message,
                actionStatus: 'success',
                actionError: null,
                actionResultMessage: data.message ?? 'Action submitted.',
              }
            : message,
        ),
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : 'request failed';
      setMessages((previous) =>
        previous.map((chatMessage, index) =>
          index === messageIndex
            ? { ...chatMessage, actionStatus: 'error', actionError: message }
            : chatMessage,
        ),
      );
    }
  }, []);

  const sendMessage = useCallback(async () => {
    const trimmed = input.trim();
    if (trimmed.length === 0 || isStreaming) return;

    const userMessage: ChatMessage = { role: 'user', content: trimmed };
    const history = [...messages, userMessage];

    setMessages([...history, { role: 'assistant', content: '' }]);
    setInput('');
    setIsStreaming(true);
    setStreamProgress('Analyzing request');
    setErrorBanner(null);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const token = getAccessToken();
      const response = await fetch('/api/feature-guide/chat', {
        method: 'POST',
        signal: controller.signal,
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          messages: history.map(({ role, content }) => ({ role, content })),
          currentRoute: currentRouteKey,
        }),
      });

      if (!response.ok || !response.body) throw new Error(`request failed (${response.status})`);

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let frameBoundary = buffer.indexOf('\n\n');
        while (frameBoundary !== -1) {
          const frame = buffer.slice(0, frameBoundary);
          buffer = buffer.slice(frameBoundary + 2);
          frameBoundary = buffer.indexOf('\n\n');

          const dataLine = frame.split('\n').find((line) => line.startsWith('data:'));
          if (!dataLine) continue;
          const payload = parseSseDataPayload(dataLine.slice('data:'.length));
          if (!payload) continue;

          if (payload.error) {
            setErrorBanner(payload.error);
            continue;
          }
          if (payload.done) {
            setStreamProgress(null);
            continue;
          }
          if (payload.progress) {
            setStreamProgress(payload.progress);
            continue;
          }
          if (payload.action) {
            setMessages((previous) => appendActionToLastAssistant(previous, payload.action!));
            continue;
          }
          if (typeof payload.delta === 'string' && payload.delta.length > 0) {
            setStreamProgress('Writing response');
            setMessages((previous) => appendDeltaToLastAssistant(previous, payload.delta!));
          }
        }
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      const message = error instanceof Error ? error.message : 'request failed';
      setErrorBanner(message);
    } finally {
      setIsStreaming(false);
      setStreamProgress(null);
      abortRef.current = null;
    }
  }, [input, messages, isStreaming, currentRouteKey]);

  const cancel = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setIsStreaming(false);
    setStreamProgress(null);
  }, []);

  if (!user) return null;

  return (
    <>
      <button
        type="button"
        aria-label={isOpen ? 'Close HR agent' : 'Open HR agent'}
        onClick={() => setIsOpen((open) => !open)}
        className="fixed bottom-20 right-4 z-50 inline-flex h-12 w-12 items-center justify-center rounded-full bg-info text-white shadow-lg hover:bg-info-strong lg:bottom-6"
      >
        {isOpen ? <X size={20} /> : <Sparkles size={20} />}
      </button>

      {isOpen && (
        <div
          role="dialog"
          aria-label="HR agent"
          className="fixed bottom-28 right-4 z-50 flex w-[min(42rem,calc(100vw-2rem))] max-w-[calc(100vw-2rem)] flex-col rounded-lg border border-neutral-200 bg-white shadow-2xl lg:bottom-20"
          style={{ height: 'min(78vh, 42rem)' }}
        >
          <header className="flex items-center justify-between border-b border-neutral-200 px-4 py-3">
            <div>
              <div className="text-sm font-semibold text-neutral-900">HR agent</div>
              <div className="text-xs text-neutral-500">
                Ask how to use features or draft requests you can submit.
              </div>
            </div>
            <button
              type="button"
              aria-label="Close"
              onClick={() => setIsOpen(false)}
              className="rounded p-1 text-neutral-500 hover:bg-neutral-100 hover:text-neutral-700"
            >
              <X size={16} />
            </button>
          </header>

          <div
            data-testid="feature-guide-messages"
            className="flex-1 overflow-y-auto px-4 py-3 text-sm"
          >
            {messages.length === 0 && (
              <div className="text-neutral-500">
                Hi {user.email.split('@')[0]} — ask me how to use a feature, like{' '}
                <span className="italic">“request annual leave tomorrow”</span> or{' '}
                <span className="italic">“submit reimbursement for lunch 120000 idr”</span>.
              </div>
            )}
            {messages.map((message, index) => (
              <div key={index} className="mb-3">
                <div
                  className={
                    message.role === 'user'
                      ? 'rounded-md bg-info-bg px-3 py-2 text-neutral-900'
                      : 'rounded-md bg-neutral-100 px-3 py-2 text-neutral-800'
                  }
                >
                  {message.content ? (
                    message.role === 'assistant' ? (
                      <MarkdownMessage content={message.content} />
                    ) : (
                      message.content
                    )
                  ) : isStreaming && index === messages.length - 1 ? (
                    '...'
                  ) : (
                    ''
                  )}
                </div>
                {message.role === 'assistant' && message.action && (
                  <ActionReviewCard
                    action={message.action}
                    status={message.actionStatus ?? 'idle'}
                    error={message.actionError ?? null}
                    resultMessage={message.actionResultMessage}
                    onSubmit={() => void executeAction(index, message.action!)}
                  />
                )}
              </div>
            ))}
            {isStreaming && streamProgress && (
              <div
                role="status"
                aria-live="polite"
                className="mb-3 inline-flex items-center gap-2 rounded-md border border-info/20 bg-info-bg px-3 py-2 text-xs font-medium text-neutral-700"
              >
                <Loader2 size={14} className="animate-spin text-info" />
                {streamProgress}
              </div>
            )}
            {errorBanner && (
              <div className="mb-3 rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
                {errorBanner}
              </div>
            )}
          </div>

          <form
            onSubmit={(event) => {
              event.preventDefault();
              void sendMessage();
            }}
            className="flex items-center gap-2 border-t border-neutral-200 px-3 py-2"
          >
            <input
              type="text"
              aria-label="Ask the HR agent"
              value={input}
              onChange={(event) => setInput(event.target.value)}
              placeholder="Ask about a feature…"
              disabled={isStreaming}
              className="flex-1 rounded-md border border-neutral-200 px-3 py-2 text-sm focus:border-info focus:outline-none focus:ring-1 focus:ring-info disabled:bg-neutral-50"
            />
            {isStreaming ? (
              <button
                type="button"
                onClick={cancel}
                className="rounded-md bg-neutral-200 px-3 py-2 text-xs font-medium text-neutral-700 hover:bg-neutral-300"
              >
                Stop
              </button>
            ) : (
              <button
                type="submit"
                aria-label="Send"
                disabled={input.trim().length === 0}
                className="inline-flex items-center justify-center rounded-md bg-info px-3 py-2 text-white hover:bg-info-strong disabled:bg-neutral-300"
              >
                <Send size={16} />
              </button>
            )}
          </form>
        </div>
      )}
    </>
  );
}

type MarkdownBlock =
  | { type: 'heading'; level: 3 | 4; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'unordered-list'; items: string[] }
  | { type: 'ordered-list'; items: string[] };

function MarkdownMessage({ content }: { content: string }) {
  const blocks = parseMarkdownBlocks(content);

  return (
    <div className="space-y-2">
      {blocks.map((block, index) => {
        if (block.type === 'heading') {
          const Heading = block.level === 3 ? 'h3' : 'h4';
          return (
            <Heading key={index} className="text-sm font-semibold text-neutral-900">
              {renderInlineMarkdown(block.text)}
            </Heading>
          );
        }
        if (block.type === 'unordered-list') {
          return (
            <ul key={index} className="list-disc space-y-1 pl-5">
              {block.items.map((item, itemIndex) => (
                <li key={itemIndex}>{renderInlineMarkdown(item)}</li>
              ))}
            </ul>
          );
        }
        if (block.type === 'ordered-list') {
          return (
            <ol key={index} className="list-decimal space-y-1 pl-5">
              {block.items.map((item, itemIndex) => (
                <li key={itemIndex}>{renderInlineMarkdown(item)}</li>
              ))}
            </ol>
          );
        }
        return (
          <p key={index} className="leading-relaxed">
            {renderInlineMarkdown(block.text)}
          </p>
        );
      })}
    </div>
  );
}

function parseMarkdownBlocks(content: string): MarkdownBlock[] {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const blocks: MarkdownBlock[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index] ?? '';
    const trimmed = line.trim();
    if (!trimmed) {
      index += 1;
      continue;
    }

    const heading = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (heading) {
      blocks.push({
        type: 'heading',
        level: heading[1]!.length <= 3 ? 3 : 4,
        text: heading[2]!,
      });
      index += 1;
      continue;
    }

    const unorderedMatch = /^[-*]\s+(.+)$/.exec(trimmed);
    if (unorderedMatch) {
      const items: string[] = [];
      while (index < lines.length) {
        const match = /^[-*]\s+(.+)$/.exec((lines[index] ?? '').trim());
        if (!match) break;
        items.push(match[1]!);
        index += 1;
      }
      blocks.push({ type: 'unordered-list', items });
      continue;
    }

    const orderedMatch = /^\d+[.)]\s+(.+)$/.exec(trimmed);
    if (orderedMatch) {
      const items: string[] = [];
      while (index < lines.length) {
        const match = /^\d+[.)]\s+(.+)$/.exec((lines[index] ?? '').trim());
        if (!match) break;
        items.push(match[1]!);
        index += 1;
      }
      blocks.push({ type: 'ordered-list', items });
      continue;
    }

    const paragraph: string[] = [];
    while (index < lines.length) {
      const next = (lines[index] ?? '').trim();
      if (!next || /^(#{1,4})\s+/.test(next) || /^[-*]\s+/.test(next) || /^\d+[.)]\s+/.test(next)) {
        break;
      }
      paragraph.push(next);
      index += 1;
    }
    blocks.push({ type: 'paragraph', text: paragraph.join(' ') });
  }

  return blocks;
}

function renderInlineMarkdown(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const inlinePattern = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^)\s]+\))/g;
  let cursor = 0;
  let match: RegExpExecArray | null;

  while ((match = inlinePattern.exec(text)) !== null) {
    if (match.index > cursor) nodes.push(text.slice(cursor, match.index));
    const token = match[0];

    if (token.startsWith('**')) {
      nodes.push(
        <strong key={nodes.length} className="font-semibold text-neutral-900">
          {token.slice(2, -2)}
        </strong>,
      );
    } else if (token.startsWith('`')) {
      nodes.push(
        <code key={nodes.length} className="rounded bg-white px-1 py-0.5 text-[0.8125em]">
          {token.slice(1, -1)}
        </code>,
      );
    } else {
      const linkMatch = /^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/.exec(token);
      if (linkMatch) {
        nodes.push(
          <a
            key={nodes.length}
            href={linkMatch[2]}
            target="_blank"
            rel="noreferrer"
            className="font-medium text-info hover:underline"
          >
            {linkMatch[1]}
          </a>,
        );
      } else {
        nodes.push(token);
      }
    }
    cursor = match.index + token.length;
  }

  if (cursor < text.length) nodes.push(text.slice(cursor));
  return nodes;
}

function ActionReviewCard({
  action,
  status,
  error,
  resultMessage,
  onSubmit,
}: {
  action: AgentActionDraft;
  status: ActionStatus;
  error: string | null;
  resultMessage?: string;
  onSubmit: () => void;
}) {
  const hasMissingFields = action.missingFields.length > 0;
  const isSubmitting = status === 'submitting';

  return (
    <div className="mt-2 rounded-lg border border-info/30 bg-white p-3 shadow-sm">
      <div className="text-sm font-semibold text-neutral-900">{action.title}</div>
      <div className="mt-1 text-xs text-neutral-700">{action.summary}</div>

      {Object.keys(action.fields).length > 0 && (
        <div className="mt-3 space-y-1 text-xs">
          {Object.entries(action.fields).map(([key, value]) => (
            <div
              key={key}
              className="flex flex-col gap-0.5 rounded bg-neutral-50 px-2 py-1 sm:flex-row sm:justify-between"
            >
              <span className="font-medium text-neutral-600">{key}</span>
              <span className="break-words text-neutral-800">{formatActionValue(value)}</span>
            </div>
          ))}
        </div>
      )}

      {hasMissingFields && (
        <div className="mt-3 rounded-md border border-neutral-200 bg-neutral-50 px-2 py-2 text-xs text-neutral-700">
          <div className="font-semibold">Missing fields</div>
          <div className="mt-1 flex flex-wrap gap-1">
            {action.missingFields.map((field) => (
              <span key={field} className="rounded bg-white px-1.5 py-0.5">
                {field}
              </span>
            ))}
          </div>
        </div>
      )}

      {action.warnings?.map((warning) => (
        <div key={warning} className="mt-2 text-xs text-neutral-700">
          {warning}
        </div>
      ))}

      {error && (
        <div className="mt-2 rounded-md border border-danger-border bg-danger-bg px-2 py-2 text-xs text-danger">
          {error}
        </div>
      )}

      {resultMessage && (
        <div className="mt-2 rounded-md border border-neutral-200 bg-neutral-50 px-2 py-2 text-xs text-neutral-700">
          {resultMessage}
        </div>
      )}

      <button
        type="button"
        onClick={onSubmit}
        disabled={hasMissingFields || isSubmitting || status === 'success'}
        aria-label={`Submit ${action.title}`}
        className="mt-3 w-full rounded-md bg-info px-3 py-2 text-xs font-medium text-white hover:bg-info-strong disabled:bg-neutral-300"
      >
        {isSubmitting ? 'Submitting…' : status === 'success' ? 'Submitted' : 'Submit'}
      </button>
    </div>
  );
}

function formatActionValue(value: unknown): string {
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return JSON.stringify(value);
}

function appendDeltaToLastAssistant(messages: ChatMessage[], delta: string): ChatMessage[] {
  if (messages.length === 0) return messages;
  const last = messages[messages.length - 1]!;
  if (last.role !== 'assistant') return messages;
  const updated: ChatMessage = { ...last, content: last.content + delta };
  return [...messages.slice(0, -1), updated];
}

function appendActionToLastAssistant(
  messages: ChatMessage[],
  action: AgentActionDraft,
): ChatMessage[] {
  if (messages.length === 0) return messages;
  const last = messages[messages.length - 1]!;
  if (last.role !== 'assistant') return messages;
  const updated: ChatMessage = { ...last, action, actionStatus: 'idle', actionError: null };
  return [...messages.slice(0, -1), updated];
}
