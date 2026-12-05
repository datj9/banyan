/**
 * Round-actions UI (HR-18 slice 4): feedback, excuse, outcome, cancel.
 *
 * Exports two components used by admin-candidate-detail:
 *   - FeedbackForm    — visible to assigned non-excused panel members
 *   - RoundActionsBar — HR-only outcome / cancel + per-panel-member excuse
 *
 * Precondition enforcement lives on the server. The UI surfaces
 * server-returned StructuredHttpException codes
 * (`RECRUIT_FEEDBACK_INCOMPLETE`, `RECRUIT_FEEDBACK_EMPTY`) as inline
 * banner messages on the outcome buttons.
 */
import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { X, UserMinus, CheckCircle2, XCircle, Ban } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useT } from '@/providers/ui-prefs';
import { getUserMessage } from '@/lib/errors';
import { ApiError } from '@/lib/errors';

export interface PanelMember {
  id: string;
  userId: string;
  excusedAt: string | null;
  excusedReason: string | null;
}

export interface FeedbackRow {
  id: string;
  interviewerUserId: string;
  rating: number;
  recommendation: 'hire' | 'no_hire' | 'maybe';
  comments: string | null;
  submittedAt: string;
}

// ─── FeedbackForm ──────────────────────────────────────────────────────────

interface FeedbackFormProps {
  interviewId: string;
  onSubmitted: () => void | Promise<void>;
}

export function FeedbackForm({ interviewId, onSubmitted }: FeedbackFormProps) {
  const t = useT();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const fd = new FormData(e.currentTarget);
    const body = {
      rating: Number.parseInt((fd.get('rating') as string) ?? '3', 10),
      recommendation: fd.get('recommendation') as string,
      strengths: ((fd.get('strengths') as string) ?? '').trim() || undefined,
      weaknesses: ((fd.get('weaknesses') as string) ?? '').trim() || undefined,
      comments: ((fd.get('comments') as string) ?? '').trim() || undefined,
    };
    try {
      await apiFetch(`/admin/interviews/${interviewId}/feedback`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      await onSubmitted();
    } catch (err) {
      setError(getUserMessage(err, t, t('error')));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      className="space-y-3 rounded-lg border border-success-border bg-success-bg p-4"
    >
      <h5 className="text-sm font-bold text-success-strong">{t('submitFeedback')}</h5>
      {error && (
        <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {error}
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label
            htmlFor={`feedback-rating-${interviewId}`}
            className="mb-1 block text-xs font-semibold text-neutral-600"
          >
            {t('rating')}
          </label>
          <select
            id={`feedback-rating-${interviewId}`}
            name="rating"
            defaultValue="3"
            className="w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm"
          >
            {[1, 2, 3, 4, 5].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label
            htmlFor={`feedback-rec-${interviewId}`}
            className="mb-1 block text-xs font-semibold text-neutral-600"
          >
            {t('recommendation')}
          </label>
          <select
            id={`feedback-rec-${interviewId}`}
            name="recommendation"
            defaultValue="maybe"
            className="w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm"
          >
            <option value="hire">{t('recommendation_hire')}</option>
            <option value="no_hire">{t('recommendation_no_hire')}</option>
            <option value="maybe">{t('recommendation_maybe')}</option>
          </select>
        </div>
        <div className="sm:col-span-2">
          <label
            htmlFor={`feedback-comments-${interviewId}`}
            className="mb-1 block text-xs font-semibold text-neutral-600"
          >
            {t('comments')}
          </label>
          <textarea
            id={`feedback-comments-${interviewId}`}
            name="comments"
            rows={2}
            className="w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm"
          />
        </div>
      </div>
      <div className="flex justify-end">
        <button
          type="submit"
          disabled={saving}
          className="rounded-lg bg-green-700 px-3 py-1.5 text-sm font-semibold text-white hover:bg-green-800 disabled:opacity-50"
        >
          {saving ? t('saving') : t('submitFeedback')}
        </button>
      </div>
    </form>
  );
}

// ─── RoundActionsBar ───────────────────────────────────────────────────────

interface RoundActionsBarProps {
  interviewId: string;
  candidateId: string;
  isHr: boolean;
  panel: Array<PanelMember & { email?: string; fullName?: string | null }>;
  onChanged: () => void | Promise<void>;
}

export function RoundActionsBar({ interviewId, isHr, panel, onChanged }: RoundActionsBarProps) {
  const t = useT();
  const [showExcuseFor, setShowExcuseFor] = useState<string | null>(null);
  const [showCancel, setShowCancel] = useState(false);
  const [outcomeError, setOutcomeError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);

  const feedbackQ = useQuery({
    queryKey: ['admin', 'interviews', interviewId, 'feedback'],
    queryFn: () =>
      apiFetch<{ feedback: FeedbackRow[] }>(`/admin/interviews/${interviewId}/feedback`),
  });
  const feedback = feedbackQ.data?.feedback ?? [];

  const handleOutcome = async (outcome: 'passed' | 'failed') => {
    setOutcomeError(null);
    setWorking(true);
    try {
      await apiFetch(`/admin/interviews/${interviewId}/outcome`, {
        method: 'POST',
        body: JSON.stringify({ outcome }),
      });
      await onChanged();
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.code === 'RECRUIT_FEEDBACK_INCOMPLETE') {
          setOutcomeError(t('outcomeBlockedIncomplete'));
        } else if (err.code === 'RECRUIT_FEEDBACK_EMPTY') {
          setOutcomeError(t('outcomeBlockedEmpty'));
        } else {
          setOutcomeError(getUserMessage(err, t, t('error')));
        }
      } else {
        setOutcomeError(getUserMessage(err, t, t('error')));
      }
    } finally {
      setWorking(false);
    }
  };

  if (!isHr) return null;

  return (
    <div className="space-y-3 rounded-lg border border-neutral-200 bg-white p-3">
      <h5 className="text-xs font-bold uppercase tracking-wide text-neutral-500">
        {t('roundActions')}
      </h5>

      <ul className="space-y-1.5 text-xs">
        {panel.map((member) => {
          const submitted = feedback.some((f) => f.interviewerUserId === member.userId);
          const excused = member.excusedAt !== null;
          return (
            <li
              key={member.id}
              className="flex items-center justify-between rounded border border-neutral-100 px-2 py-1.5"
            >
              <span className="truncate">{member.fullName ?? member.email ?? member.userId}</span>
              <span className="flex items-center gap-1.5">
                {submitted && (
                  <span className="text-[10px] uppercase text-success">{t('submitted')}</span>
                )}
                {excused && (
                  <span className="text-[10px] uppercase text-amber">{t('excused')}</span>
                )}
                {!submitted && !excused && (
                  <button
                    type="button"
                    onClick={() => setShowExcuseFor(member.userId)}
                    className="inline-flex items-center gap-0.5 rounded p-1 text-amber hover:bg-amber-bg"
                    title={t('excuse')}
                  >
                    <UserMinus size={12} /> {t('excuse')}
                  </button>
                )}
              </span>
            </li>
          );
        })}
      </ul>

      {outcomeError && (
        <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {outcomeError}
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={working}
          onClick={() => void handleOutcome('passed')}
          className="inline-flex items-center gap-1 rounded-lg bg-success px-3 py-1.5 text-xs font-semibold text-white hover:bg-success disabled:opacity-50"
        >
          <CheckCircle2 size={12} /> {t('markPassed')}
        </button>
        <button
          type="button"
          disabled={working}
          onClick={() => void handleOutcome('failed')}
          className="inline-flex items-center gap-1 rounded-lg bg-danger px-3 py-1.5 text-xs font-semibold text-white hover:bg-danger disabled:opacity-50"
        >
          <XCircle size={12} /> {t('markFailed')}
        </button>
        <button
          type="button"
          onClick={() => setShowCancel(true)}
          className="inline-flex items-center gap-1 rounded-lg border border-neutral-300 px-3 py-1.5 text-xs font-semibold text-neutral-600 hover:bg-neutral-50"
        >
          <Ban size={12} /> {t('cancelRound')}
        </button>
      </div>

      {showExcuseFor && (
        <ReasonModal
          title={t('excuseInterviewer')}
          confirmLabel={t('excuse')}
          onCancel={() => setShowExcuseFor(null)}
          onConfirm={async (reason) => {
            await apiFetch(`/admin/interviews/${interviewId}/excuse`, {
              method: 'POST',
              body: JSON.stringify({ userId: showExcuseFor, reason }),
            });
            setShowExcuseFor(null);
            await onChanged();
          }}
        />
      )}
      {showCancel && (
        <ReasonModal
          title={t('cancelRound')}
          confirmLabel={t('cancelRound')}
          onCancel={() => setShowCancel(false)}
          onConfirm={async (reason) => {
            await apiFetch(`/admin/interviews/${interviewId}/cancel`, {
              method: 'POST',
              body: JSON.stringify({ reason }),
            });
            setShowCancel(false);
            await onChanged();
          }}
        />
      )}
    </div>
  );
}

// ─── ReasonModal ──────────────────────────────────────────────────────────

interface ReasonModalProps {
  title: string;
  confirmLabel: string;
  onCancel: () => void;
  onConfirm: (reason: string) => Promise<void>;
}

function ReasonModal({ title, confirmLabel, onCancel, onConfirm }: ReasonModalProps) {
  const t = useT();
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (reason.trim().length === 0) {
      setError(t('reasonRequired'));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onConfirm(reason.trim());
    } catch (err) {
      setError(getUserMessage(err, t, t('error')));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-neutral-900/50 p-4">
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-base font-bold text-neutral-800">{title}</h3>
          <button
            type="button"
            onClick={onCancel}
            className="text-neutral-400 hover:text-neutral-600"
          >
            <X size={16} />
          </button>
        </div>
        {error && (
          <p className="mb-2 rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
            {error}
          </p>
        )}
        <label
          htmlFor="reason-modal-input"
          className="mb-1 block text-xs font-semibold text-neutral-600"
        >
          {t('reason')}
        </label>
        <textarea
          id="reason-modal-input"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          rows={3}
          className="w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm"
        />
        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg border border-neutral-200 px-4 py-2 text-sm font-semibold text-neutral-600 hover:bg-neutral-50"
          >
            {t('cancel')}
          </button>
          <button
            type="button"
            onClick={() => void submit()}
            disabled={saving}
            className="rounded-lg bg-danger px-4 py-2 text-sm font-semibold text-white hover:bg-danger disabled:opacity-50"
          >
            {saving ? t('saving') : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
